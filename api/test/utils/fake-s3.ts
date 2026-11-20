import { createHash } from 'crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import { verifySigV4 } from './sigv4';

/**
 * An in-process S3-compatible server for the e2e suites — the part of object
 * storage Sua actually uses, with signatures CHECKED.
 *
 * It replaced `s3rver`, for two reasons. s3rver verified no signature at all,
 * so a PUT carrying a different content type or size than the link was signed
 * for succeeded in e2e whether or not the link bound it — the upload limits
 * could only be tested by doing the signature maths in a unit spec. And it was
 * unmaintained: it pulled in `dicer` (a HIGH advisory with no patched release)
 * and fast-xml-parser 3.x, both only to serve features Sua never calls.
 *
 * Supported, path-style only (STORAGE_FORCE_PATH_STYLE):
 *   GET    /                   ListBuckets (the readiness probe)
 *   PUT    /<bucket>/<key>     a presigned upload, or the SDK's PutObject (an encrypted document)
 *   GET    /<bucket>/<key>     a presigned download honouring response-content-type, or the SDK's GetObject
 *   HEAD   /<bucket>/<key>
 *   DELETE /<bucket>/<key>     the SDK's DeleteObject (header-signed)
 * Anything else answers 501 with an S3-style error, so a new use is loud rather
 * than silently half-working.
 */

interface StoredObject {
  body: Buffer;
  contentType: string;
}

export interface FakeS3 {
  /** Objects stored, keyed by `<bucket>/<key>`. */
  readonly objects: Map<string, StoredObject>;
  /** Every request refused, newest last — handy when an assertion needs to say WHY. */
  readonly refused: Array<{ method: string; path: string; code: string }>;
}

let server: Server | undefined;
let state: FakeS3 | undefined;

const xmlEscape = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${xmlEscape(message)}</Message></Error>`;
  res.writeHead(status, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** The query value for `name`, read from the raw URL (already signature-checked). */
function queryValue(rawUrl: string, name: string): string | undefined {
  const q = rawUrl.indexOf('?');
  if (q < 0) return undefined;
  for (const part of rawUrl.slice(q + 1).split('&')) {
    const i = part.indexOf('=');
    if (decodeURIComponent(i < 0 ? part : part.slice(0, i)) === name) {
      return i < 0 ? '' : decodeURIComponent(part.slice(i + 1));
    }
  }
  return undefined;
}

/** Start the server on the port in STORAGE_ENDPOINT, with the bucket in STORAGE_BUCKET. */
export async function startFakeS3(): Promise<FakeS3> {
  const endpoint = new URL(process.env.STORAGE_ENDPOINT as string);
  const bucket = process.env.STORAGE_BUCKET as string;
  const accessKey = process.env.STORAGE_ACCESS_KEY as string;
  const secretKey = process.env.STORAGE_SECRET_KEY as string;
  const current: FakeS3 = { objects: new Map(), refused: [] };
  state = current;

  server = createServer((req, res) => {
    void (async () => {
      const rawUrl = req.url ?? '/';
      const method = (req.method ?? 'GET').toUpperCase();
      const refuse = (status: number, code: string, message: string) => {
        current.refused.push({ method, path: rawUrl.split('?')[0], code });
        sendError(res, status, code, message);
      };
      try {
        const body = await readBody(req);
        // A body longer or shorter than the Content-Length it was sent with is
        // framed away by Node before we see it; checking here as well keeps the
        // signed length meaningful even if that ever changes.
        const declared = req.headers['content-length'];
        if (declared !== undefined && Number(declared) !== body.length) {
          return refuse(400, 'IncompleteBody', 'The body does not match Content-Length');
        }

        const verdict = verifySigV4(
          { method, rawUrl, headers: req.headers, body },
          (key) => (key === accessKey ? secretKey : undefined),
        );
        if (!verdict.ok) return refuse(verdict.status, verdict.code, verdict.message);

        const path = rawUrl.split('?')[0];
        if (path === '/' && method === 'GET') {
          const xml =
            '<?xml version="1.0" encoding="UTF-8"?>\n<ListAllMyBucketsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
            '<Owner><ID>fake-s3</ID><DisplayName>fake-s3</DisplayName></Owner>' +
            `<Buckets><Bucket><Name>${xmlEscape(bucket)}</Name><CreationDate>2026-01-01T00:00:00.000Z</CreationDate></Bucket></Buckets>` +
            '</ListAllMyBucketsResult>';
          res.writeHead(200, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(xml) });
          return res.end(xml);
        }

        const [, bucketName, ...keyParts] = path.split('/').map((s) => decodeURIComponent(s));
        const key = keyParts.join('/');
        if (bucketName !== bucket) return refuse(404, 'NoSuchBucket', 'The specified bucket does not exist');
        if (!key) return refuse(501, 'NotImplemented', `${method} on a bucket is not supported by the fake`);
        const id = `${bucketName}/${key}`;

        switch (method) {
          case 'PUT': {
            current.objects.set(id, {
              body,
              contentType: (req.headers['content-type'] as string | undefined) ?? 'binary/octet-stream',
            });
            res.writeHead(200, { etag: `"${createHash('md5').update(body).digest('hex')}"` });
            return res.end();
          }
          case 'GET':
          case 'HEAD': {
            const obj = current.objects.get(id);
            if (!obj) return refuse(404, 'NoSuchKey', 'The specified key does not exist.');
            const headers: Record<string, string | number> = {
              // The response-* overrides are part of the signed query, so a
              // client cannot change them without breaking the signature.
              'content-type': queryValue(rawUrl, 'response-content-type') ?? obj.contentType,
              'content-length': obj.body.length,
            };
            const disposition = queryValue(rawUrl, 'response-content-disposition');
            if (disposition) headers['content-disposition'] = disposition;
            res.writeHead(200, headers);
            return res.end(method === 'HEAD' ? undefined : obj.body);
          }
          case 'DELETE': {
            current.objects.delete(id);
            res.writeHead(204);
            return res.end();
          }
          default:
            return refuse(501, 'NotImplemented', `${method} is not supported by the fake`);
        }
      } catch (err) {
        // A malformed percent-encoding, mostly. Never let a test hang on it.
        refuse(400, 'InvalidRequest', (err as Error).message);
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    server!.listen(Number(endpoint.port), endpoint.hostname, () => resolve());
  });
  const bound = (server.address() as AddressInfo).port;
  if (bound !== Number(endpoint.port)) throw new Error(`fake S3 bound ${bound}, expected ${endpoint.port}`);
  return current;
}

export async function stopFakeS3(): Promise<void> {
  const s = server;
  server = undefined;
  state = undefined;
  if (!s) return;
  s.closeAllConnections();
  await new Promise<void>((resolve) => s.close(() => resolve()));
}

/** The running server's state; throws if none is running, so a test cannot read a stale one. */
export function fakeS3(): FakeS3 {
  if (!state) throw new Error('fake S3 is not running');
  return state;
}
