import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { maskPii, type ConversationListItem, type MessageDto, type MessagesResponse } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { Contract, Conversation, Message, TeacherProfile, User } from '../database/entities';
import { teacherPhotoUrl } from '../teachers/teacher-photo-url';
import { toConversationDto, toMessageDto } from './comms-view';
import { NotificationsService } from './notifications.service';

/**
 * In-app messaging (Phase 6). A single per-contract thread between the contract's
 * parent and teacher. Bodies are PII-masked server-side so personal phone numbers
 * never leak. Admins may read a thread only for dispute/safeguarding review, and
 * every such read is written to the audit log.
 */
@Injectable()
export class MessagingService {
  constructor(
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(TeacherProfile)
    private readonly teacherProfiles: Repository<TeacherProfile>,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async listConversations(userId: string, origin?: string): Promise<ConversationListItem[]> {
    const contracts = await this.contracts.find({
      where: [{ parentId: userId }, { teacherId: userId }],
    });
    if (contracts.length === 0) {
      return [];
    }
    const byContract = new Map(contracts.map((c) => [c.id, c]));
    const rows = await this.conversations.find({
      where: { contractId: In(contracts.map((c) => c.id)) },
      order: { createdAt: 'DESC' },
    });

    // Batch-resolve the counterpart's display name (the tutor for a parent, the
    // parent for a tutor) so chat rows read as names, not "Tutor"/"Parent".
    const counterpartOf = (contractId: string): string | undefined => {
      const contract = byContract.get(contractId);
      if (!contract) return undefined;
      return userId === contract.parentId ? contract.teacherId : contract.parentId;
    };
    const counterpartIds = [...new Set(rows.map((c) => counterpartOf(c.contractId)).filter(Boolean))] as string[];
    const nameById = new Map(
      (counterpartIds.length ? await this.users.find({ where: { id: In(counterpartIds) } }) : []).map((u) => [
        u.id,
        u.fullName ?? undefined,
      ]),
    );
    // The counterpart's APPROVED photo, from the same batched set of ids. A row
    // only resolves for a TUTOR — parents have no photo — so a tutor's own inbox
    // simply keeps the generic glyph.
    const photoKeyById = new Map(
      (counterpartIds.length
        ? await this.teacherProfiles.find({
            where: { userId: In(counterpartIds) },
            // Only the two columns needed: the same row carries the AES-GCM
            // Ghana Card ciphertext and its blind index, and there is no reason
            // to pull the most sensitive field in the product into memory to
            // draw an avatar.
            select: { userId: true, photoKey: true },
          })
        : []
      ).map((t) => [t.userId, t.photoKey]),
    );

    const items: ConversationListItem[] = [];
    for (const c of rows) {
      const [last, unreadCount] = await Promise.all([
        this.messages.findOne({ where: { conversationId: c.id }, order: { createdAt: 'DESC' } }),
        this.unreadCount(c.id, userId),
      ]);
      const counterpartId = counterpartOf(c.contractId);
      items.push({
        ...toConversationDto(c),
        lastMessage: last ? toMessageDto(last) : null,
        unreadCount,
        counterpartName: counterpartId ? nameById.get(counterpartId) : undefined,
        counterpartPhotoUrl: counterpartId
          ? teacherPhotoUrl(counterpartId, photoKeyById.get(counterpartId) ?? null, origin) ?? null
          : null,
      });
    }
    return items;
  }

  async listMessages(userId: string, contractId: string): Promise<MessagesResponse> {
    const contract = await this.mustContract(contractId);
    this.assertParty(contract, userId);
    const conversation = await this.getOrCreate(contractId);
    const rows = await this.messages.find({
      where: { conversationId: conversation.id },
      order: { createdAt: 'ASC' },
    });
    return { conversation: toConversationDto(conversation), messages: rows.map(toMessageDto) };
  }

  async send(userId: string, contractId: string, body: string): Promise<MessageDto> {
    const contract = await this.mustContract(contractId);
    this.assertParty(contract, userId);
    const conversation = await this.getOrCreate(contractId);
    const { masked } = maskPii(body);
    const message = await this.messages.save(
      this.messages.create({ conversationId: conversation.id, senderId: userId, body: masked }),
    );
    const recipient = userId === contract.parentId ? contract.teacherId : contract.parentId;
    await this.notifications.record({
      userId: recipient,
      template: 'message_received',
      payload: { contractId, conversationId: conversation.id, messageId: message.id },
    });
    return toMessageDto(message);
  }

  /** Mark every message not sent by this user as read. */
  async markRead(userId: string, contractId: string): Promise<void> {
    const contract = await this.mustContract(contractId);
    this.assertParty(contract, userId);
    const conversation = await this.conversations.findOne({ where: { contractId } });
    if (!conversation) {
      return;
    }
    await this.messages
      .createQueryBuilder()
      .update(Message)
      .set({ readAt: () => 'now()' })
      .where('conversation_id = :cid AND sender_id != :uid AND read_at IS NULL', {
        cid: conversation.id,
        uid: userId,
      })
      .execute();
  }

  /** Admin read-only access for dispute/safeguarding review — audited. */
  async adminListMessages(adminId: string, contractId: string): Promise<MessagesResponse> {
    const contract = await this.mustContract(contractId);
    const conversation = await this.getOrCreate(contractId);
    const rows = await this.messages.find({
      where: { conversationId: conversation.id },
      order: { createdAt: 'ASC' },
    });
    await this.audit.record({
      actorId: adminId,
      action: 'conversation.read',
      entityType: 'conversations',
      entityId: conversation.id,
      changes: { contractId: contract.id, messageCount: rows.length },
    });
    return { conversation: toConversationDto(conversation), messages: rows.map(toMessageDto) };
  }

  /** Snapshot the thread for dispute evidence (Phase 5 hook). */
  async snapshotForContract(
    contractId: string,
  ): Promise<{ senderId: string; body: string; createdAt: string }[]> {
    const conversation = await this.conversations.findOne({ where: { contractId } });
    if (!conversation) {
      return [];
    }
    const rows = await this.messages.find({
      where: { conversationId: conversation.id },
      order: { createdAt: 'ASC' },
    });
    return rows.map((m) => ({
      senderId: m.senderId,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
    }));
  }

  // --- internals ---

  private async getOrCreate(contractId: string): Promise<Conversation> {
    const existing = await this.conversations.findOne({ where: { contractId } });
    if (existing) {
      return existing;
    }
    return this.conversations.save(this.conversations.create({ contractId }));
  }

  private async mustContract(contractId: string): Promise<Contract> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) {
      throw new NotFoundException('Contract not found');
    }
    return contract;
  }

  private assertParty(contract: Contract, userId: string): void {
    if (userId !== contract.parentId && userId !== contract.teacherId) {
      throw new ForbiddenException('Not a party to this contract');
    }
  }

  private unreadCount(conversationId: string, userId: string): Promise<number> {
    return this.messages
      .createQueryBuilder('m')
      .where('m.conversation_id = :cid AND m.sender_id != :uid AND m.read_at IS NULL', {
        cid: conversationId,
        uid: userId,
      })
      .getCount();
  }
}
