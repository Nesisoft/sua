import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { Request } from 'express';
import { describeFileSize } from '@sua/shared';

/**
 * Read a request's raw body — a file the client sent as-is, not JSON — and
 * refuse anything over `maxBytes`.
 *
 * Nest's parsers only read JSON and form bodies, so for an image or a PDF the
 * request stream is still unread when the handler runs and nothing has bounded
 * its size. Two checks, because a client can send a body two ways:
 *
 *  - with `Content-Length`, which every Sua client does: an oversized file is
 *    refused before a single byte is read, so a 2 GB upload costs nothing;
 *  - without it (chunked): bytes are counted as they arrive, and the connection
 *    is dropped the moment the count passes the limit. That client gets no
 *    readable answer, but no Sua client sends a body that way, and a stream
 *    that does not end on its own is exactly what this must not wait for.
 */
export async function readUploadBody(req: Request, maxBytes: number): Promise<Buffer> {
  const tooLarge = (size: number) =>
    new PayloadTooLargeException(
      `This file is ${describeFileSize(size)}; the limit is ${describeFileSize(maxBytes)}.`,
    );

  const declared = req.headers['content-length'];
  if (declared !== undefined) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new BadRequestException('The upload has an invalid Content-Length.');
    }
    if (size > maxBytes) throw tooLarge(size);
  }

  // A body some parser has already read cannot be read again, and waiting for
  // it would hang the request. The type check in front of this keeps JSON away,
  // so reaching here means a client sent something unexpected.
  if (req.readableEnded) {
    throw new BadRequestException('The file could not be read. Please try again.');
  }

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const onData = (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        cleanup();
        req.destroy();
        reject(tooLarge(total));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      resolve(Buffer.concat(chunks, total));
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}
