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
});
