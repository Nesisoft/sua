import { Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'crypto';
import { AppConfigService } from '../config/app-config.service';

/**
 * Application-layer encryption for Act 843 sensitive fields (Ghana Card numbers,
 * KYC data). AES-256-GCM authenticated encryption for storage, plus a
 * deterministic HMAC "blind index" for equality / uniqueness lookups (the
 * randomised ciphertext can't be searched). 32-byte keys are derived from the
 * configured secrets via SHA-256 so any sufficiently strong secret works.
 *
 * Used by the teacher KYC flows in later phases; provided and tested here.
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
   * Deterministic keyed hash for equality lookups on an encrypted field
   * (e.g. detecting a duplicate Ghana Card number without storing it in clear).
   */
  blindIndex(value: string): string {
    return createHmac('sha256', this.blindIndexKey)
      .update(value.trim().toLowerCase())
      .digest('hex');
  }
}
