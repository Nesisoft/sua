import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetAndMigrate } from './utils/reset-db';
import { startS3rver, stopS3rver } from './utils/s3rver';
import { createTestApp } from './utils/test-app';

describe('health checks', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    await resetAndMigrate();
    await startS3rver();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app.close();
    await stopS3rver();
  });

  it('liveness is green', async () => {
    const res = await http.get('/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('readiness reports all dependencies up', async () => {
    const res = await http.get('/health/ready').expect(200);
    expect(res.body.status).toBe('ok');
    expect(Object.keys(res.body.info)).toEqual(
      expect.arrayContaining(['database', 'redis', 'storage', 'migrations']),
    );
  });
});
