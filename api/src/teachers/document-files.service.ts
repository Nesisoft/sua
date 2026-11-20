import {
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID, timingSafeEqual } from 'crypto';
import { Not, Like, Repository } from 'typeorm';
import { isUploadContentType, SYSTEM_SENTINEL_USER_ID } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../compliance/crypto.service';
import { AppConfigService } from '../config/app-config.service';
import { User } from '../database/entities/identity.entities';
import { TeacherDocument } from '../database/entities/teacher.entities';
import { StorageService } from '../storage/storage.service';

/**
 * Where encrypted KYC documents live. The prefix is how a reader knows what it
 * holds: a key under it is an encrypted file, while a key under `uploads/` is a
 * document stored before encryption existed (see `kyc:encrypt`, which moves
 * those across).
 */
export const KYC_OBJECT_PREFIX = 'kyc/';

/** The purpose a view link's MAC is derived under, so it can never pass as any other link. */
const LINK_PURPOSE = 'kyc-document-link';

const STAFF_ROLES = new Set(['admin', 'super_admin']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isEncryptedDocumentKey(key: string): boolean {
  return key.startsWith(KYC_OBJECT_PREFIX);
}

/**
 * The context an encrypted file is bound to. Using the storage key means a file
 * moved or copied to another key no longer decrypts.
 */
function contextFor(key: string): string {
  return `sua:kyc-file:v1:${key}`;
}

/**
 * The file's type travels INSIDE the encryption: `[u16 length][type][bytes]`.
 * Object metadata would be readable and changeable by anyone with access to the
 * bucket, and the type decides how an admin's browser treats the file.
 */
function pack(contentType: string, bytes: Buffer): Buffer {
  const type = Buffer.from(contentType, 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(type.length);
  return Buffer.concat([length, type, bytes]);
}

function unpack(plain: Buffer): { contentType: string; bytes: Buffer } {
  if (plain.length < 2) throw new Error('Encrypted document is truncated');
  const length = plain.readUInt16BE(0);
  if (plain.length < 2 + length) throw new Error('Encrypted document is truncated');
  return {
    contentType: plain.subarray(2, 2 + length).toString('utf8'),
    bytes: plain.subarray(2 + length),
  };
}

/** A name for the downloaded file, so a saved copy opens in the right program. */
const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
};

export interface DocumentFile {
  contentType: string;
  bytes: Buffer;
  filename: string;
}

/** What `encryptStored` found and did. Ids only — never anything a document shows. */
export interface EncryptStoredReport {
  applied: boolean;
  /** Documents whose file is not yet encrypted. */
  found: number;
  /** Encrypted and moved under `kyc/` (always 0 on a dry run). */
  encrypted: string[];
  /** The row points at a file that is not in storage — nothing to encrypt. */
  missing: string[];
  /** Replaced by the tutor while this ran; left for their new upload. */
  skipped: string[];
}

export interface DocumentLink {
  e?: string;
  v?: string;
  s?: string;
}

/**
 * KYC documents — Ghana Card images, certificates, GES licences — encrypted by
 * Sua before they reach storage, and decrypted only for an admin reviewing them.
 *
 * Storage alone protected them until now: anyone holding the bucket's access
 * key, or finding it misconfigured, could read every tutor's national ID. With
 * this, they would also need `FIELD_ENCRYPTION_KEY`, which never leaves the API
 * — the same protection the Ghana Card NUMBER already has, under the same key.
 * It does not help if the API's own settings are taken, because both secrets are
 * there; nothing published should claim more than that.
 */
@Injectable()
export class DocumentFilesService {
  private readonly logger = new Logger(DocumentFilesService.name);

  constructor(
    private readonly storage: StorageService,
    private readonly crypto: CryptoService,
    private readonly config: AppConfigService,
    @InjectRepository(TeacherDocument) private readonly documents: Repository<TeacherDocument>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AuditService,
  ) {}

  /** Encrypt a tutor's file and store it under a new key. Returns the key. */
  async store(userId: string, contentType: string, bytes: Buffer): Promise<string> {
    const key = `${KYC_OBJECT_PREFIX}${userId}/${randomUUID()}`;
    const envelope = this.crypto.encryptBytes(pack(contentType, bytes), contextFor(key));
    await this.storage.putObject(key, envelope, 'application/octet-stream');
    return key;
  }

  /**
   * Read a stored document back as the file the tutor sent.
   *
   * A key outside `kyc/` is a document stored before encryption: it is served as
   * it is, and its stored type is trusted only if it is one Sua accepts —
   * anything else goes out as a download, never as something a browser renders.
   */
  async read(key: string): Promise<{ contentType: string; bytes: Buffer }> {
    const object = await this.storage.getObject(key);
    if (isEncryptedDocumentKey(key)) {
      return unpack(this.crypto.decryptBytes(object.body, contextFor(key)));
    }
    const stored = object.contentType?.trim().toLowerCase() ?? '';
    return {
      contentType: isUploadContentType(stored) ? stored : 'application/octet-stream',
      bytes: object.body,
    };
  }

  /** Best-effort delete; a leftover object must never fail the request that replaced it. */
  async remove(key: string): Promise<void> {
    try {
      await this.storage.deleteObject(key);
    } catch (err) {
      this.logger.warn(`failed to delete document object ${key}: ${(err as Error).message}`);
    }
  }

  /**
   * A link an admin's browser can open in a new tab, which cannot send the
   * console's Bearer token — so the link carries its own proof. It names the
   * admin it was made for (who is then recorded as having viewed the document)
   * and expires after `STORAGE_SIGNED_URL_TTL_SECONDS`, the same lifetime the
   * storage provider's signed links had.
   */
  viewUrl(origin: string, documentId: string, viewerId: string, now: Date = new Date()): string {
    const expires = Math.floor(now.getTime() / 1000) + this.config.env.STORAGE_SIGNED_URL_TTL_SECONDS;
    const sig = this.sign(documentId, viewerId, expires);
    const query = new URLSearchParams({ e: String(expires), v: viewerId, s: sig });
    return `${origin}/kyc-files/${documentId}?${query.toString()}`;
  }

  /**
   * Serve a document to whoever holds a valid link, and record who looked.
   *
   * The admin is checked again here, not just when the link was made: someone
   * suspended or demoted in the minutes since must not be able to use a link
   * they already hold.
   */
  async openWithLink(documentId: string, link: DocumentLink, now: Date = new Date()): Promise<DocumentFile> {
    const expires = Number(link.e);
    if (!link.e || !Number.isSafeInteger(expires) || !link.v || !UUID.test(link.v) || !link.s) {
      throw new ForbiddenException('This link is not valid.');
    }
    if (!this.matches(link.s, this.sign(documentId, link.v, expires))) {
      throw new ForbiddenException('This link is not valid.');
    }
    if (now.getTime() / 1000 > expires) {
      throw new GoneException(
        'This link has expired. Go back to the verification page, refresh it, and open the document again.',
      );
    }

    const viewer = await this.users.findOne({ where: { id: link.v } });
    if (!viewer || !STAFF_ROLES.has(viewer.role) || viewer.status !== 'active') {
      throw new ForbiddenException('This link is not valid.');
    }
    const doc = await this.documents.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException('Document not found');

    const file = await this.read(doc.fileUrl);
    // Who looked at which document, never what it shows.
    await this.audit.record({
      actorId: viewer.id,
      action: 'teacher.document_viewed',
      entityType: 'teacher_documents',
      entityId: doc.id,
      changes: { teacherId: doc.teacherId, docType: doc.docType },
    });
    const ext = EXTENSIONS[file.contentType] ?? 'bin';
    return { ...file, filename: `${doc.docType}.${ext}` };
  }

  /**
   * Encrypt every document stored before encryption existed — the one-off
   * behind `kyc:encrypt`.
   *
   * A dry run (the default) only counts and lists; it does not read storage.
   * Applied, each file is read, encrypted under a new `kyc/` key, the row
   * repointed, and only THEN the plaintext deleted — so a failure part-way
   * leaves the old file in place and the document still openable, and running
   * it again picks up where it stopped.
   *
   * The repoint only lands if the row still points at the file that was read: a
   * tutor who re-uploaded in the meantime has a newer, already-encrypted file,
   * and this must not put the old one back over it.
   */
  async encryptStored(apply: boolean): Promise<EncryptStoredReport> {
    const rows = await this.documents.find({
      where: { fileUrl: Not(Like(`${KYC_OBJECT_PREFIX}%`)) },
      order: { uploadedAt: 'ASC' },
    });
    const report: EncryptStoredReport = {
      applied: apply,
      found: rows.length,
      encrypted: [],
      missing: [],
      skipped: [],
    };
    if (!apply) return report;

    for (const row of rows) {
      const oldKey = row.fileUrl;
      let file: { contentType: string; bytes: Buffer };
      try {
        file = await this.read(oldKey);
      } catch (err) {
        const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
        if (status === 404) {
          report.missing.push(row.id);
          continue;
        }
        throw err;
      }
      const newKey = await this.store(row.teacherId, file.contentType, file.bytes);
      const moved = await this.documents.update({ id: row.id, fileUrl: oldKey }, { fileUrl: newKey });
      if (!moved.affected) {
        await this.remove(newKey);
        report.skipped.push(row.id);
        continue;
      }
      // Another row could in principle name the same file; only the last one out deletes it.
      const stillUsed = await this.documents.count({ where: { fileUrl: oldKey } });
      if (stillUsed === 0) await this.remove(oldKey);
      await this.audit.record({
        // A one-off run, not anyone's action: the System Sentinel owns it.
        actorId: SYSTEM_SENTINEL_USER_ID,
        action: 'teacher.document_encrypted',
        entityType: 'teacher_documents',
        entityId: row.id,
        changes: { docType: row.docType },
      });
      report.encrypted.push(row.id);
    }
    return report;
  }

  private sign(documentId: string, viewerId: string, expires: number): string {
    return this.crypto.mac(LINK_PURPOSE, `${documentId}|${viewerId}|${expires}`).toString('base64url');
  }

  private matches(given: string, expected: string): boolean {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
