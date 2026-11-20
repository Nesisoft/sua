import { PayloadTooLargeException } from '@nestjs/common';
import type { Request } from 'express';
import { PassThrough } from 'stream';
import { readUploadBody } from './read-upload-body';

/** A request stand-in: a stream with headers, which is all the reader uses. */
function fakeRequest(headers: Record<string, string> = {}): PassThrough & { headers: Record<string, string> } {
  const stream = new PassThrough() as PassThrough & { headers: Record<string, string> };
  stream.headers = headers;
  return stream;
}

describe('readUploadBody', () => {
  it('returns the bytes that were sent', async () => {
    const req = fakeRequest({ 'content-length': '5' });
    const read = readUploadBody(req as unknown as Request, 10);
    req.end(Buffer.from('hello'));
    await expect(read).resolves.toEqual(Buffer.from('hello'));
  });

  it('refuses a declared size over the limit without reading anything', async () => {
    const req = fakeRequest({ 'content-length': '11' });
    const onData = jest.fn();
    req.on('data', onData);
    req.pause();
    await expect(readUploadBody(req as unknown as Request, 10)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
    expect(onData).not.toHaveBeenCalled();
  });

  it('drops a chunked body the moment it passes the limit', async () => {
    const req = fakeRequest();
    const read = readUploadBody(req as unknown as Request, 10);
    req.write(Buffer.alloc(6));
    req.write(Buffer.alloc(6));
    await expect(read).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(req.destroyed).toBe(true);
  });

  it('refuses a malformed Content-Length', async () => {
    const req = fakeRequest({ 'content-length': 'lots' });
    await expect(readUploadBody(req as unknown as Request, 10)).rejects.toThrow('invalid Content-Length');
  });
});
