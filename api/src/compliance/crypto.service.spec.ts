import { AppConfigService } from '../config/app-config.service';
import { CryptoService } from './crypto.service';

function makeService(): CryptoService {
  const config = {
    env: {
      FIELD_ENCRYPTION_KEY: 'unit-test-field-encryption-key-123456',
      BLIND_INDEX_KEY: 'unit-test-blind-index-key-123456',
    },
  } as AppConfigService;
  return new CryptoService(config);
}

describe('CryptoService', () => {
  const svc = makeService();

  it('encrypts and decrypts a field (round-trip)', () => {
    const plaintext = 'GHA-123456789-0';
    const ciphertext = svc.encryptField(plaintext);
    expect(ciphertext.startsWith('v1:')).toBe(true);
    expect(ciphertext).not.toContain(plaintext);
    expect(svc.decryptField(ciphertext)).toBe(plaintext);
  });

  it('uses a random IV so identical plaintext yields different ciphertext', () => {
    expect(svc.encryptField('same')).not.toBe(svc.encryptField('same'));
  });

  it('detects tampering via the GCM auth tag', () => {
    const parts = svc.encryptField('secret').split(':');
    const data = Buffer.from(parts[3], 'base64');
    data[0] ^= 0xff;
    parts[3] = data.toString('base64');
    expect(() => svc.decryptField(parts.join(':'))).toThrow();
  });

  it('rejects malformed ciphertext', () => {
    expect(() => svc.decryptField('not-a-valid-token')).toThrow();
  });

  it('produces a deterministic, case/whitespace-insensitive blind index', () => {
    expect(svc.blindIndex(' GHA-1 ')).toBe(svc.blindIndex('gha-1'));
    expect(svc.blindIndex('a')).not.toBe(svc.blindIndex('b'));
  });

  describe('files', () => {
    const file = Buffer.from('\xff\xd8 the front of a national ID card', 'latin1');
    const ctx = 'sua:kyc-file:v1:kyc/u1/a';

    it('round-trips a file and never contains its bytes', () => {
      const env = svc.encryptBytes(file, ctx);
      expect(env.subarray(0, 5).toString('ascii')).toBe('SUAF1');
      expect(env.includes(Buffer.from('national ID'))).toBe(false);
      expect(Buffer.compare(svc.decryptBytes(env, ctx), file)).toBe(0);
    });

    it('refuses a file under a different context (moved to another key)', () => {
      const env = svc.encryptBytes(file, ctx);
      expect(() => svc.decryptBytes(env, 'sua:kyc-file:v1:kyc/u2/b')).toThrow();
    });

    it('refuses an altered file', () => {
      const env = svc.encryptBytes(file, ctx);
      env[env.length - 1] ^= 0x01;
      expect(() => svc.decryptBytes(env, ctx)).toThrow();
    });

    it('says plainly when a file is not one of ours', () => {
      expect(() => svc.decryptBytes(file, ctx)).toThrow('Not an encrypted Sua file');
      expect(() => svc.decryptBytes(Buffer.from('SUAF1'), ctx)).toThrow('Not an encrypted Sua file');
    });

    it('cannot be decrypted with a different key', () => {
      const other = new CryptoService({
        env: { FIELD_ENCRYPTION_KEY: 'a-different-field-key-0000000000', BLIND_INDEX_KEY: 'x'.repeat(32) },
      } as AppConfigService);
      expect(() => other.decryptBytes(svc.encryptBytes(file, ctx), ctx)).toThrow();
    });
  });

  it('derives a separate MAC per purpose, so one kind of link cannot pass as another', () => {
    expect(svc.mac('a', 'm').equals(svc.mac('a', 'm'))).toBe(true);
    expect(svc.mac('a', 'm').equals(svc.mac('b', 'm'))).toBe(false);
    expect(svc.mac('a', 'm').equals(svc.mac('a', 'n'))).toBe(false);
  });
});
