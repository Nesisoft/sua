import { readFileSync } from 'fs';
import { resolve } from 'path';
import { APP_STORE_IDENTITY } from '@sua/shared';
import type { AppConfigService } from '../../config/app-config.service';
import type { RedisService } from '../../redis/redis.service';
import { ApnsPushSender } from './apns-push-sender';
import {
  FcmPushSender,
  LogPushSender,
  PushRouter,
  PushTokenRevoked,
  pushSenderProvider,
  type PushSender,
  type PushTarget,
} from './push-sender';

const target = (platform: string): PushTarget => ({ token: `tok_${platform}`, platform, app: 'parent' });
const message = { title: 't', body: 'b' };

describe('PushRouter', () => {
  const fake = (name: string, platforms: string[]) => {
    const send = jest.fn(async () => ({ providerRef: name }));
    return { sender: { name, platforms, send } as PushSender, send };
  };

  it('sends each phone through the gateway for its platform', async () => {
    const fcm = fake('fcm', ['android', 'web']);
    const apns = fake('apns', ['ios']);
    const router = new PushRouter([fcm.sender, apns.sender]);

    expect(router.platforms).toEqual(['android', 'web', 'ios']);
    expect(router.name).toBe('fcm+apns');
    await expect(router.send(target('ios'), message)).resolves.toEqual({ providerRef: 'apns' });
    await expect(router.send(target('android'), message)).resolves.toEqual({ providerRef: 'fcm' });
    expect(apns.send).toHaveBeenCalledTimes(1);
    expect(fcm.send).toHaveBeenCalledTimes(1);
  });

  it('refuses a platform nothing can reach rather than guessing', async () => {
    const router = new PushRouter([fake('fcm', ['android']).sender]);
    await expect(router.send(target('ios'), message)).rejects.toThrow(/No push gateway/);
  });
});

describe('the push gateway the API runs', () => {
  const log = new LogPushSender();
  const fcm = { name: 'fcm', platforms: ['android', 'web'] } as unknown as FcmPushSender;
  const apns = { name: 'apns', platforms: ['ios'] } as unknown as ApnsPushSender;
  const build = (env: Record<string, string>) =>
    (pushSenderProvider as { useFactory: (...a: unknown[]) => PushSender }).useFactory(
      { env } as unknown as AppConfigService,
      log,
      fcm,
      apns,
    );
  const keys = { APNS_KEY_P8: 'k', APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' };

  it('logs only, in development, whatever else is set', () => {
    expect(build({ PUSH_SENDER: 'log', ...keys })).toBe(log);
  });

  it('is FCM alone until the APNs key is configured — iPhones stay unreachable, as before', () => {
    expect(build({ PUSH_SENDER: 'fcm', APNS_KEY_P8: '', APNS_KEY_ID: '', APNS_TEAM_ID: '' })).toBe(fcm);
  });

  it('adds iPhones once it is', () => {
    const sender = build({ PUSH_SENDER: 'fcm', ...keys });
    expect(sender).toBeInstanceOf(PushRouter);
    expect(sender.platforms).toContain('ios');
  });
});

describe('FcmPushSender', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const sender = () =>
    new FcmPushSender(
      { env: { FCM_PROJECT_ID: 'sua-gh', FCM_BASE_URL: 'https://fcm.test' } } as unknown as AppConfigService,
      { client: { get: jest.fn(async () => 'cached-access-token') } } as unknown as RedisService,
    );
  const reply = (status: number, body: unknown) => {
    global.fetch = jest.fn(async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  };

  it('reports an unregistered app instance as a dead token', async () => {
    reply(404, {
      error: {
        code: 404,
        status: 'NOT_FOUND',
        details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }],
      },
    });
    await expect(sender().send(target('android'), message)).rejects.toBeInstanceOf(PushTokenRevoked);
  });

  it('does NOT report a plain 404 (a wrong project id) as a dead token', async () => {
    reply(404, { error: { code: 404, status: 'NOT_FOUND', message: 'Requested entity was not found.' } });
    const err = await sender().send(target('android'), message).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PushTokenRevoked);
  });
});

describe('APNs topics', () => {
  // The topic the server sends to IS the app's bundle id. If the two drift,
  // every push to that app's iPhones is refused (DeviceTokenNotForTopic).
  it.each([
    ['parent', 'parent'],
    ['teacher', 'teacher'],
  ] as const)('the %s app’s bundle id is the topic its pushes go to', (app, dir) => {
    const appJson = JSON.parse(
      readFileSync(resolve(__dirname, `../../../../mobile/apps/${dir}/app.json`), 'utf8'),
    ) as { expo: { ios: { bundleIdentifier: string } } };
    expect(APP_STORE_IDENTITY[app].iosBundleId).toBe(appJson.expo.ios.bundleIdentifier);
  });
});
