import { createHash, createHmac } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { UPLOAD_MAX_BYTES } from '@sua/shared';
import type { AppConfigService } from '../config/app-config.service';
import { StorageService } from './storage.service';

/**
 * That the content type is SIGNED into the presigned PUT.
 *
 * This is the only place in the suite that can catch a regression here. The
 * e2e storage harness is s3rver, which verifies no signature at all — so a PUT
 * carrying the wrong content-type succeeds there whether or not the URL binds
 * it. Nothing short of recomputing the signature the way a real S3 server does
 * can tell the two apart.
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

  const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
  const hmac = (k: string | Buffer, d: string) =>
    createHmac('sha256', k).update(d, 'utf8').digest();
  /** RFC 3986 — SigV4's encoding, which encodeURIComponent does not quite give. */
  const enc = (s: string) =>
    encodeURIComponent(s).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );

  /**
   * The signature a real S3-compatible server computes for this URL, given the
   * headers the client actually puts on the wire. Equal to `X-Amz-Signature`
   * means the PUT is accepted; different means 403.
   */
  const serverSignature = (urlStr: string, clientHeaders: Record<string, string>): string => {
    const url = new URL(urlStr);
    const params = new URLSearchParams(url.search);
    params.delete('X-Amz-Signature');

    const canonicalQuery = [...params.entries()]
      .map(([k, v]) => [enc(k), enc(v)] as const)
      .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
      .map(([k, v]) => `${k}=${v}`)
      .join('&');

    const signedHeaders = (params.get('X-Amz-SignedHeaders') as string).split(';');
    const present: Record<string, string> = { host: url.host };
    for (const [k, v] of Object.entries(clientHeaders)) present[k.toLowerCase()] = v;
    const canonicalHeaders = signedHeaders
      .map((h) => `${h}:${(present[h] ?? '').trim()}\n`)
      .join('');

    const canonicalRequest = [
      'PUT',
      url.pathname
        .split('/')
        .map((seg) => enc(decodeURIComponent(seg)))
        .join('/'),
      canonicalQuery,
      canonicalHeaders,
      signedHeaders.join(';'),
      'UNSIGNED-PAYLOAD',
    ].join('\n');

    const scope = (params.get('X-Amz-Credential') as string).split('/').slice(1).join('/');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      params.get('X-Amz-Date') as string,
      scope,
      sha(canonicalRequest),
    ].join('\n');

    const [date, region, svc] = scope.split('/');
    let k = hmac(`AWS4${SECRET}`, date);
    k = hmac(k, region);
    k = hmac(k, svc);
    k = hmac(k, 'aws4_request');
    return createHmac('sha256', k).update(stringToSign, 'utf8').digest('hex');
  };

  const accepts = (urlStr: string, headers: Record<string, string>): boolean =>
    serverSignature(urlStr, headers) ===
    (new URL(urlStr).searchParams.get('X-Amz-Signature') as string);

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
    // and R2 is reported to refuse the parameter outright. s3rver checks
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
