import { Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'crypto';

/**
 * The first bytes of every encrypted file. A file that does not start with them
 * is not one of ours, and `decryptBytes` says so rather than reporting a failed
 * authentication tag, which reads like tampering.
 */
const FILE_MAGIC = Buffer.from('SUAF1', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;
import { AppConfigService } from '../config/app-config.service';

/**
 * Application-layer encryption for Act 843 sensitive fields (Ghana Card numbers,
 * KYC data). AES-256-GCM authenticated encryption for storage, plus a
 * deterministic HMAC "blind index" for equality / uniqueness lookups (the
 * randomised ciphertext can't be searched). 32-byte keys are derived from the
 * configured secrets via SHA-256 so any sufficiently strong secret works.
 *
 * Also encrypts whole files (`encryptBytes`), which is how KYC documents are
 * stored, and derives per-purpose MAC keys for short-lived links.
 */
@Injectable()
export class CryptoService {
  private static readonly VERSION = 'v1';
  private readonly key: Buffer;
  private readonly blindIndexKey: Buffer;

  constructor(config: AppConfigService) {
    this.key = createHash('sha256').update(config.env.FIELD_ENCRYPTION_KEY).digest();
    this.blindIndexKey = createHash('sha256').update(config.env.BLIND_INDEX_KEY).digest();
  }

  /** Encrypt a plaintext field. Returns `v1:<iv>:<tag>:<ciphertext>` (base64 parts). */
  encryptField(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      CryptoService.VERSION,
      iv.toString('base64'),
      tag.toString('base64'),
      ciphertext.toString('base64'),
    ].join(':');
  }

  /** Decrypt a value produced by encryptField. Throws if tampered or malformed. */
  decryptField(packed: string): string {
    const parts = packed.split(':');
    if (parts.length !== 4 || parts[0] !== CryptoService.VERSION) {
      throw new Error('Malformed or unsupported ciphertext');
    }
    const [, ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  /**
   * Encrypt a whole file: `SUAF1 | iv | tag | ciphertext`, AES-256-GCM under the
   * same key as the Ghana Card number.
   *
   * `context` is bound in as additional authenticated data and must be given
   * again to decrypt. Callers pass the object's storage key, so an encrypted
   * file copied or moved to another key — one tutor's ID card swapped onto
   * another tutor's record by someone with write access to the bucket — fails
   * to decrypt instead of being shown as the wrong person's document.
   */
  encryptBytes(plaintext: Buffer, context: string): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([FILE_MAGIC, iv, cipher.getAuthTag(), ciphertext]);
  }

  /** Decrypt a file produced by `encryptBytes`. Throws if it is not ours, was altered, or the context differs. */
  decryptBytes(envelope: Buffer, context: string): Buffer {
    const header = FILE_MAGIC.length + IV_BYTES + TAG_BYTES;
    if (envelope.length < header || !envelope.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)) {
      throw new Error('Not an encrypted Sua file');
    }
    const iv = envelope.subarray(FILE_MAGIC.length, FILE_MAGIC.length + IV_BYTES);
    const tag = envelope.subarray(FILE_MAGIC.length + IV_BYTES, header);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(envelope.subarray(header)), decipher.final()]);
  }

  /**
   * A keyed MAC for signing short-lived links, under a key derived from the
   * field-encryption secret for this one `purpose`. Deriving per purpose means a
   * MAC minted for one kind of link can never be replayed as another, and no
   * new secret has to be configured.
   */
  mac(purpose: string, message: string): Buffer {
    const subkey = createHmac('sha256', this.key).update(`sua:${purpose}:v1`).digest();
    return createHmac('sha256', subkey).update(message, 'utf8').digest();
  }

  /**
   * Deterministic keyed hash for equality lookups on an encrypted field
   * (e.g. detecting a duplicate Ghana Card number without storing it in clear).
   */
  blindIndex(value: string): string {
    return createHmac('sha256', this.blindIndexKey)
      .update(value.trim().toLowerCase())
      .digest('hex');
  }
}
