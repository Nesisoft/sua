import { createHash, createHmac, timingSafeEqual } from 'crypto';

/**
 * AWS Signature Version 4, VERIFIED the way an S3-compatible server checks it.
 *
 * Shared by the in-process fake S3 the e2e suites run against (`fake-s3.ts`)
 * and by the signing spec (`src/storage/storage.service.spec.ts`), whose first
 * assertion is that this reproduces the AWS SDK's own signature. That assertion
 * is what keeps every other use honest: a verifier that disagreed with the SDK
 * would refuse honest uploads, and one that accepted anything would prove
 * nothing.
 *
 * Covers both ways a request is authenticated:
 *  - a presigned URL (query auth): what a tutor's phone uses to PUT a document
 *    and what a browser uses to GET one. The payload is `UNSIGNED-PAYLOAD`;
 *    which headers are bound is whatever `X-Amz-SignedHeaders` lists.
 *  - an `Authorization` header: what the SDK sends for DeleteObject and
 *    ListBuckets. The payload hash travels in `x-amz-content-sha256` and is
 *    checked against the body actually received.
 */

export interface SigV4Request {
  method: string;
  /** Path plus RAW query string, exactly as received (`req.url` on a Node server). */
  rawUrl: string;
  /** Header names lower-cased, as Node's http module gives them. */
  headers: Record<string, string | string[] | undefined>;
  /** The body received; only consulted when a header-authenticated request signs its payload. */
  body?: Buffer;
}

export type SigV4Verdict =
  | { ok: true; accessKey: string; presigned: boolean }
  | { ok: false; status: number; code: string; message: string };

/** How far a header-signed request's clock may drift from ours (S3 allows 15 minutes). */
const MAX_SKEW_MS = 15 * 60 * 1000;
const ALGORITHM = 'AWS4-HMAC-SHA256';

const sha256Hex = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 — SigV4's encoding, which encodeURIComponent does not quite give. */
export const rfc3986 = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The raw query as decoded pairs. Parsed by hand rather than with
 * URLSearchParams, which reads `+` as a space — SigV4 never does, so a key
 * containing a literal plus would canonicalise differently from the signer.
 */
function queryPairs(rawQuery: string): Array<[string, string]> {
  if (!rawQuery) return [];
  return rawQuery.split('&').map((part) => {
    const i = part.indexOf('=');
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? '' : part.slice(i + 1);
    return [decodeURIComponent(k), decodeURIComponent(v)];
  });
}

const headerValue = (headers: SigV4Request['headers'], name: string): string | undefined => {
  const v = headers[name];
  return Array.isArray(v) ? v.join(',') : v;
};

/** `20261119T190700Z` → milliseconds, or NaN. */
function parseAmzDate(s: string | undefined): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s ?? '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

interface Parts {
  accessKey: string;
  scope: string;
  amzDate: string;
  signedHeaders: string[];
  signature: string;
  payloadHash: string;
  presigned: boolean;
  /** Query pairs that take part in the canonical query (everything but the signature). */
  canonicalPairs: Array<[string, string]>;
}

const deny = (status: number, code: string, message: string): SigV4Verdict => ({ ok: false, status, code, message });

function parts(req: SigV4Request, now: number): Parts | SigV4Verdict {
  const q = req.rawUrl.indexOf('?');
  const pairs = queryPairs(q < 0 ? '' : req.rawUrl.slice(q + 1));
  const query = new Map(pairs);

  if (query.has('X-Amz-Algorithm')) {
    if (query.get('X-Amz-Algorithm') !== ALGORITHM) return deny(400, 'AuthorizationQueryParametersError', 'Unsupported algorithm');
    const credential = query.get('X-Amz-Credential') ?? '';
    const amzDate = query.get('X-Amz-Date') ?? '';
    const expires = Number(query.get('X-Amz-Expires'));
    const signed = parseAmzDate(amzDate);
    if (!Number.isFinite(signed) || !Number.isInteger(expires) || expires < 1 || expires > 604_800) {
      return deny(400, 'AuthorizationQueryParametersError', 'X-Amz-Date or X-Amz-Expires is missing or malformed');
    }
    if (now > signed + expires * 1000) return deny(403, 'AccessDenied', 'Request has expired');
    const [accessKey, ...scope] = credential.split('/');
    return {
      accessKey,
      scope: scope.join('/'),
      amzDate,
      signedHeaders: (query.get('X-Amz-SignedHeaders') ?? '').split(';').filter(Boolean),
      signature: query.get('X-Amz-Signature') ?? '',
      payloadHash: query.get('X-Amz-Content-Sha256') ?? 'UNSIGNED-PAYLOAD',
      presigned: true,
      canonicalPairs: pairs.filter(([k]) => k !== 'X-Amz-Signature'),
    };
  }

  const auth = headerValue(req.headers, 'authorization');
  if (!auth) return deny(403, 'AccessDenied', 'Anonymous access is not allowed');
  const m = /^AWS4-HMAC-SHA256 Credential=([^,]+),\s*SignedHeaders=([^,]+),\s*Signature=([0-9a-f]+)$/.exec(auth.trim());
  if (!m) return deny(400, 'AuthorizationHeaderMalformed', 'Unparseable Authorization header');
  const amzDate = headerValue(req.headers, 'x-amz-date') ?? '';
  const signed = parseAmzDate(amzDate);
  if (!Number.isFinite(signed)) return deny(403, 'AccessDenied', 'x-amz-date is missing or malformed');
  if (Math.abs(now - signed) > MAX_SKEW_MS) return deny(403, 'RequestTimeTooSkewed', 'Request time is too far from ours');
  const payloadHash = headerValue(req.headers, 'x-amz-content-sha256');
  if (!payloadHash) return deny(400, 'InvalidRequest', 'x-amz-content-sha256 is required');
  const [accessKey, ...scope] = m[1].split('/');
  return {
    accessKey,
    scope: scope.join('/'),
    amzDate,
    signedHeaders: m[2].split(';'),
    signature: m[3],
    payloadHash,
    presigned: false,
    canonicalPairs: pairs,
  };
}

/**
 * The signature a server computes for this request. Exported so the signing
 * spec can compare it with what the SDK put in the URL.
 */
export function computeSignature(req: SigV4Request, secretKey: string, p: Pick<Parts, 'scope' | 'amzDate' | 'signedHeaders' | 'payloadHash' | 'canonicalPairs'>): string {
  const q = req.rawUrl.indexOf('?');
  const path = q < 0 ? req.rawUrl : req.rawUrl.slice(0, q);

  // S3 does not double-encode: each segment is encoded once, so normalise
  // whatever encoding the client used to that one encoding.
  const canonicalUri = path
    .split('/')
    .map((seg) => rfc3986(decodeURIComponent(seg)))
    .join('/');

  const canonicalQuery = p.canonicalPairs
    .map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  // A signed header the client did not send canonicalises to an empty value,
  // so leaving one out is a mismatch — which is exactly how an S3 server binds
  // a header the URL names.
  const canonicalHeaders = p.signedHeaders
    .map((h) => `${h}:${(headerValue(req.headers, h) ?? '').trim().replace(/\s+/g, ' ')}\n`)
    .join('');

  const canonicalRequest = [
    req.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    p.signedHeaders.join(';'),
    p.payloadHash,
  ].join('\n');

  const stringToSign = [ALGORITHM, p.amzDate, p.scope, sha256Hex(canonicalRequest)].join('\n');
  const [date, region, service] = p.scope.split('/');
  let key = hmac(`AWS4${secretKey}`, date);
  key = hmac(key, region);
  key = hmac(key, service);
  key = hmac(key, 'aws4_request');
  return createHmac('sha256', key).update(stringToSign, 'utf8').digest('hex');
}

/** Verify a request. `secretFor` returns the secret for an access key, or undefined if unknown. */
export function verifySigV4(
  req: SigV4Request,
  secretFor: (accessKey: string) => string | undefined,
  now: Date = new Date(),
): SigV4Verdict {
  const p = parts(req, now.getTime());
  if ('ok' in p) return p;

  const secret = secretFor(p.accessKey);
  if (!secret) return deny(403, 'InvalidAccessKeyId', 'Unknown access key');
  const [date, , service, terminator] = p.scope.split('/');
  if (date !== p.amzDate.slice(0, 8) || service !== 's3' || terminator !== 'aws4_request') {
    return deny(403, 'SignatureDoesNotMatch', 'Credential scope does not match the request');
  }
  if (!p.signedHeaders.includes('host')) return deny(403, 'SignatureDoesNotMatch', 'host must be signed');

  if (!p.presigned && p.payloadHash !== 'UNSIGNED-PAYLOAD' && p.payloadHash !== sha256Hex(req.body ?? Buffer.alloc(0))) {
    return deny(400, 'XAmzContentSHA256Mismatch', 'The body does not match x-amz-content-sha256');
  }

  const expected = Buffer.from(computeSignature(req, secret, p), 'hex');
  const given = Buffer.from(p.signature, 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return deny(403, 'SignatureDoesNotMatch', 'The request signature does not match');
  }
  return { ok: true, accessKey: p.accessKey, presigned: p.presigned };
}
