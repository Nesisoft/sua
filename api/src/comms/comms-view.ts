import type {
  ConversationDto,
  MessageDto,
  NotificationDto,
  ProgressSummaryContent,
  ProgressSummaryDto,
} from '@sua/shared';
import { Conversation, Message, Notification, ProgressSummary } from '../database/entities';
import { renderNotification } from './notification-content';

export function toMessageDto(m: Message): MessageDto {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    body: m.body,
    readAt: m.readAt ? m.readAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
  };
}

export function toConversationDto(c: Conversation): ConversationDto {
  return { id: c.id, contractId: c.contractId, createdAt: c.createdAt.toISOString() };
}

export function toNotificationDto(n: Notification, now: Date = new Date()): NotificationDto {
  // Rendered here rather than stored: `now` is the request time, so "today at
  // 4:00pm" is true when the inbox is read, not when the row was queued.
  const content = renderNotification(n.template, n.payload, now);
  return {
    id: n.id,
    channel: n.channel,
    template: n.template,
    payload: n.payload,
    status: n.status,
    createdAt: n.createdAt.toISOString(),
    sentAt: n.sentAt ? n.sentAt.toISOString() : null,
    title: content.title,
    body: content.body,
  };
}

export function toProgressSummaryDto(p: ProgressSummary): ProgressSummaryDto {
  const summary = (p.summary ?? {}) as Partial<ProgressSummaryContent>;
  return {
    id: p.id,
    contractId: p.contractId,
    wardId: p.wardId,
    periodStart: p.periodStart,
    periodEnd: p.periodEnd,
    sessionsCompleted: p.sessionsCompleted,
    avgEngagement: p.avgEngagement,
    summary: {
      topics: summary.topics ?? [],
      homework: summary.homework ?? [],
      narrative: summary.narrative ?? '',
    },
    generatedAt: p.generatedAt.toISOString(),
  };
}
