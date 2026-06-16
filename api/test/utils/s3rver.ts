import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// s3rver ships no TypeScript declarations.
interface S3rverInstance {
  run(): Promise<unknown>;
  close(): Promise<void>;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const S3rver = require('s3rver') as new (opts: Record<string, unknown>) => S3rverInstance;

let server: S3rverInstance | undefined;

/** Start an in-process S3-compatible server for storage tests (no Docker needed). */
export async function startS3rver(): Promise<void> {
  const url = new URL(process.env.STORAGE_ENDPOINT as string);
  server = new S3rver({
    port: Number(url.port),
    address: '127.0.0.1',
    silent: true,
    directory: mkdtempSync(join(tmpdir(), 's3rver-')),
    configureBuckets: [{ name: process.env.STORAGE_BUCKET as string, configs: [] }],
  });
  await server.run();
}

export async function stopS3rver(): Promise<void> {
  if (server) {
    await server.close();
    server = undefined;
  }
}
