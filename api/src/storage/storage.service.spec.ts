import { BadRequestException } from '@nestjs/common';
import { UPLOAD_MAX_BYTES } from '@sua/shared';
import type { AppConfigService } from '../config/app-config.service';
import { verifySigV4 } from '../../test/utils/sigv4';
import { StorageService } from './storage.service';

/**
 * That the content type is SIGNED into the presigned PUT.
 *
 * Nothing short of recomputing the signature the way a real S3 server does
 * can tell a bound link from an unbound one. That is done here, fast and
 * precisely, and again end to end in `test/storage.e2e-spec.ts`, whose fake S3
 * runs the same verifier (`test/utils/sigv4.ts`).
 *
 * The bug this pins is not hypothetical: passing `ContentType` to
 * `PutObjectCommand` on its own is silently dropped by the presigner
 * (`X-Amz-SignedHeaders=host`, identical signature with and without), so the
 * upload allowlist constrained only what a client DECLARED to our API and a
 * teacher could still store `text/html` for an admin to open.
 */
describe('StorageService — presigned uploads bind the content type', () => {
  const SECRET = 'test-secret-key';

  const service = new StorageService({
    env: {
      STORAGE_BUCKET: 'sua-kyc',
      STORAGE_REGION: 'auto',
      STORAGE_ENDPOINT: 'http://storage.test:9000',
      STORAGE_FORCE_PATH_STYLE: true,
      STORAGE_ACCESS_KEY: 'test-access-key',
      STORAGE_SECRET_KEY: SECRET,
      STORAGE_SIGNED_URL_TTL_SECONDS: 300,
    },
  } as unknown as AppConfigService);

  /**
   * Whether an S3-compatible server would accept a PUT to this URL carrying
   * these headers. The verifier is the one the e2e fake S3 runs on, and the
   * first test below is what proves it agrees with the SDK: without that, every
   * other assertion here would be vacuous.
   */
  const accepts = (urlStr: string, headers: Record<string, string>): boolean => {
    const url = new URL(urlStr);
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    return verifySigV4(
      { method: 'PUT', rawUrl: url.pathname + url.search, headers: { host: url.host, ...lower } },
      (key) => (key === 'test-access-key' ? SECRET : undefined),
    ).ok;
  };

  const SIZE = 123_456;
  const sign = (type: string, size = SIZE) => service.getSignedUploadUrl('uploads/t1/doc', type, size);
  /** The headers an honest client puts on the wire: the signed type, and the file's real length. */
  const wire = (contentType: string, size = SIZE) => ({
    'content-type': contentType,
    'content-length': String(size),
  });

  it('reproduces the SDK signature — without this, every assertion below is vacuous', async () => {
    const { url, contentType } = await sign('image/jpeg');
    expect(accepts(url, wire(contentType))).toBe(true);
  });

  it('names content-type in X-Amz-SignedHeaders', async () => {
    const { url } = await sign('image/jpeg');
    const signed = decodeURIComponent(
      new URL(url).searchParams.get('X-Amz-SignedHeaders') as string,
    );
    expect(signed.split(';')).toContain('content-type');
  });

  it('refuses a PUT that swaps in a type a browser executes', async () => {
    const { url } = await sign('image/jpeg');
    // The attack: ask for a URL with an allowlisted type, then upload markup.
    expect(accepts(url, wire('text/html'))).toBe(false);
    expect(accepts(url, wire('image/svg+xml'))).toBe(false);
  });

  it('refuses a PUT that omits the content type entirely', async () => {
    const { url } = await sign('image/jpeg');
    expect(accepts(url, { 'content-length': String(SIZE) })).toBe(false);
  });

  it('gives two different types two different signatures', async () => {
    const a = await sign('image/jpeg');
    const b = await sign('application/pdf');
    const sig = (u: string) => new URL(u).searchParams.get('X-Amz-Signature');
    expect(sig(a.url)).not.toEqual(sig(b.url));
  });

  it('normalises the signed type and hands it back, so a client cannot mis-case it', async () => {
    // A handset reporting `IMAGE/JPEG` must not become a 403: the client echoes
    // what we return rather than what it asked with.
    const { url, contentType } = await sign('  IMAGE/JPEG  ');
    expect(contentType).toBe('image/jpeg');
    expect(accepts(url, wire(contentType))).toBe(true);
    expect(accepts(url, wire('IMAGE/JPEG'))).toBe(false);
  });

  it('will not sign a type outside the allowlist, whatever the caller is', async () => {
    // The DTO validates too, but the gate belongs with the signing: a future
    // caller that skips the controller must not be able to mint this.
    await expect(sign('text/html')).rejects.toBeInstanceOf(BadRequestException);
    await expect(sign('image/svg+xml')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('carries no checksum, so the real file is not checked against an empty one', async () => {
    // A presigned PUT has no body when it is signed. With the SDK's default
    // checksum mode the URL carried `x-amz-checksum-crc32=AAAAAA==` — the CRC32
    // of ZERO bytes — so any store that validates it rejects every real upload,
    // and R2 is reported to refuse the parameter outright. The fake S3 checks
    // neither, so only an assertion on the URL itself can catch this.
    const { url } = await sign('image/jpeg');
    const params = [...new URL(url).searchParams.keys()];
    expect(params.filter((k) => /checksum/i.test(k))).toEqual([]);
    // …and dropping it did not drop the binding this suite exists for.
    expect(new URL(url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
  });

  describe('the size limit is signed too', () => {
    it('names content-length in X-Amz-SignedHeaders and hands the size back', async () => {
      const { url, sizeBytes } = await sign('image/jpeg');
      const signed = (new URL(url).searchParams.get('X-Amz-SignedHeaders') as string).split(';');
      expect(signed).toContain('content-length');
      expect(sizeBytes).toBe(SIZE);
    });

    it('refuses a PUT of any other size — the point of signing it', async () => {
      // The attack: ask for a link for a small photo, then send something huge.
      const { url, contentType } = await sign('image/jpeg');
      expect(accepts(url, wire(contentType, SIZE + 1))).toBe(false);
      expect(accepts(url, wire(contentType, 2_000_000_000))).toBe(false);
      expect(accepts(url, { 'content-type': contentType })).toBe(false); // no length at all
    });

    it('gives two sizes two different signatures', async () => {
      const a = await sign('image/jpeg', 1000);
      const b = await sign('image/jpeg', 1001);
      const sig = (u: string) => new URL(u).searchParams.get('X-Amz-Signature');
      expect(sig(a.url)).not.toEqual(sig(b.url));
    });

    it('signs a file of exactly the limit and nothing larger', async () => {
      const at = await sign('application/pdf', UPLOAD_MAX_BYTES);
      expect(accepts(at.url, wire(at.contentType, UPLOAD_MAX_BYTES))).toBe(true);
      await expect(sign('application/pdf', UPLOAD_MAX_BYTES + 1)).rejects.toThrow(/limit is 10 MB/);
    });

    it.each([0, -1, 1.5, Number.NaN])('will not sign a size of %p', async (size) => {
      await expect(sign('image/jpeg', size)).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
