import type { FindOneOptions, Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { Notification, User, UserDevice } from '../database/entities';
import { NotificationsService } from './notifications.service';
import { PushTokenRevoked, type PushSender, type PushTarget } from './push/push-sender';
import type { SmsSender } from './sms/sms-sender';
import type { SmsRateLimiter } from './sms/sms-rate-limiter';

/**
 * Unit coverage for the notification fan-out (Phase 6): push primary, SMS
 * fallback for critical templates, in-app delivery for the rest. Repos + senders
 * are hand-rolled fakes so the routing logic is tested in isolation.
 */
describe('NotificationsService.dispatchQueued', () => {
  let queued: Notification[];
  /** Every device the user has registered — the fake repo filters like TypeORM. */
  let devices: UserDevice[];
  let user: User | null;
  let pushSend: jest.Mock;
  let smsSend: jest.Mock;
  let smsBudget: jest.Mock;

  const makeNotification = (over: Partial<Notification>): Notification =>
    ({
      id: `n_${Math.random().toString(36).slice(2)}`,
      userId: 'u1',
      channel: 'in_app',
      template: 'session_reminder',
      payload: {},
      status: 'queued',
      providerRef: null,
      createdAt: new Date(),
      sentAt: null,
      ...over,
    }) as Notification;

  /** A registered handset. `lastSeenAt` is what the dispatcher orders by. */
  const dev = (
    platform: string,
    pushToken: string,
    lastSeenAt = new Date(),
    createdAt = new Date(),
  ): UserDevice =>
    ({ id: `d_${pushToken}`, userId: 'u1', platform, pushToken, lastSeenAt, createdAt } as UserDevice);
  const android = (pushToken: string, lastSeenAt?: Date, createdAt?: Date) =>
    dev('android', pushToken, lastSeenAt, createdAt);

  function build(
    opts: {
      pushThrows?: boolean;
      pushImpl?: (target: PushTarget) => Promise<{ providerRef: string }>;
      smsBudgetExhausted?: boolean;
      pushSenderName?: string;
      pushPlatforms?: string[];
    } = {},
  ): NotificationsService {
    const notifRepo = {
      find: jest.fn(async () => queued),
      save: jest.fn(async (n: Notification) => n),
    } as unknown as Repository<Notification>;
    // Honours the platform filter and the last-seen ordering for real. A fake that
    // returns a fixed row regardless of `where` cannot tell a correct device
    // selection from a broken one, which is the entire subject of these cases.
    const deviceRepo = {
      findOne: jest.fn(async (opts: FindOneOptions<UserDevice>) => {
        const where = (opts.where ?? {}) as { platform?: { _value?: string[] } };
        const allowed: string[] | undefined = where.platform?._value;
        const matches = devices
          .filter((d) => d.pushToken)
          .filter((d) => !allowed || allowed.includes(d.platform));
        // Sort by whatever the CALLER asked for. Hardcoding the order here would
        // make the ordering case assert the fake's behaviour rather than the
        // service's — a test that passes with the fix reverted.
        const order = (opts.order ?? {}) as Record<string, unknown>;
        const key = Object.keys(order)[0] as 'lastSeenAt' | 'createdAt' | undefined;
        if (key) {
          matches.sort((a, b) => (b[key]?.getTime() ?? 0) - (a[key]?.getTime() ?? 0));
        }
        return matches[0] ?? null;
      }),
      // A dead token is forgotten; the next findOne must then not see it.
      delete: jest.fn(async (where: { id: string }) => {
        devices = devices.filter((d) => d.id !== where.id);
        return { affected: 1 };
      }),
    } as unknown as Repository<UserDevice>;
    const userRepo = {
      findOne: jest.fn(async () => user),
    } as unknown as Repository<User>;
    pushSend = opts.pushImpl
      ? jest.fn(opts.pushImpl)
      : opts.pushThrows
        ? jest.fn(async () => {
            throw new Error('fcm down');
          })
        : jest.fn(async () => ({ providerRef: 'push_1' }));
    smsSend = jest.fn(async () => ({ providerRef: 'sms_1' }));
    const push: PushSender = {
      name: opts.pushSenderName ?? 'fake',
      platforms: opts.pushPlatforms ?? ['android', 'web'],
      send: pushSend,
    };
    const sms: SmsSender = { name: 'fake', send: smsSend };
    const config = { env: { NOTIFICATION_DISPATCH_BATCH_SIZE: 100 } } as AppConfigService;
    smsBudget = jest.fn(async () => opts.smsBudgetExhausted !== true);
    const rate = { tryConsume: smsBudget } as unknown as SmsRateLimiter;
    return new NotificationsService(notifRepo, deviceRepo, userRepo, push, sms, rate, config);
  }

  beforeEach(() => {
    devices = [];
    user = { id: 'u1', phoneE164: '+233241234567', role: 'parent' } as User;
  });

  it('ignores a device the gateway cannot reach, and keeps pushing to one it can', async () => {
    // The real shape of this bug: FCM v1 needs an FCM registration token, but the
    // app's getDevicePushTokenAsync() hands back an APNs token on iOS. Adding an
    // iPhone therefore used to shadow the Android phone the user carries daily —
    // ONE device is picked, and the newest row won.
    devices = [
      android('tok_android', new Date('2026-01-01T00:00:00Z')),
      dev('ios', 'apns_token', new Date('2026-06-01T00:00:00Z')),
    ];
    queued = [makeNotification({ template: 'session_reminder' })];
    const svc = build({ pushPlatforms: ['android', 'web'] });

    const report = await svc.dispatchQueued();

    expect(report.pushed).toBe(1);
    expect(pushSend).toHaveBeenCalledWith(expect.objectContaining({ token: 'tok_android' }), expect.anything());
  });

  it('falls back rather than sending to a platform the gateway cannot deliver to', async () => {
    // iPhone only. Handing FCM an APNs token buys a guaranteed failure and a
    // wasted request, so push is skipped outright and the critical alert takes
    // the SMS route — which is the whole reason the fallback exists.
    devices = [dev('ios', 'apns_token')];
    queued = [makeNotification({ template: 'teacher_no_show' })];
    const svc = build({ pushPlatforms: ['android', 'web'] });

    const report = await svc.dispatchQueued();

    expect(pushSend).not.toHaveBeenCalled();
    expect(report.smsFallback).toBe(1);
  });

  it('prefers the handset most recently used, not the one registered first', async () => {
    // upsertDevice refreshes lastSeenAt on every launch but never createdAt, so
    // ordering by creation keeps pointing at a phone someone registered once and
    // abandoned.
    devices = [
      // Registered LAST but never opened again — createdAt ordering picks this one.
      android('tok_abandoned', new Date('2026-01-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z')),
      // Registered first, still in daily use.
      android('tok_current', new Date('2026-06-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z')),
    ];
    queued = [makeNotification({ template: 'session_reminder' })];
    const svc = build();

    await svc.dispatchQueued();

    expect(pushSend).toHaveBeenCalledWith(expect.objectContaining({ token: 'tok_current' }), expect.anything());
  });

  it('delivers via push when the recipient has a device token', async () => {
    devices = [android('tok_abc')];
    queued = [makeNotification({ template: 'session_reminder' })];
    const svc = build();
    const report = await svc.dispatchQueued();
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(smsSend).not.toHaveBeenCalled();
    expect(queued[0].status).toBe('sent');
    expect(queued[0].channel).toBe('push');
    expect(report.pushed).toBe(1);
  });

  it('falls back to SMS for a critical template when there is no push token', async () => {
    devices = [];
    queued = [makeNotification({ template: 'session_reminder' })];
    const svc = build();
    const report = await svc.dispatchQueued();
    expect(smsSend).toHaveBeenCalledTimes(1);
    expect(queued[0].status).toBe('sent');
    expect(queued[0].channel).toBe('sms');
    expect(report.smsFallback).toBe(1);
  });

  it('falls back to SMS when the push send throws (critical template)', async () => {
    devices = [android('tok_abc')];
    queued = [makeNotification({ template: 'teacher_no_show' })];
    const svc = build({ pushThrows: true });
    const report = await svc.dispatchQueued();
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(smsSend).toHaveBeenCalledTimes(1);
    expect(report.smsFallback).toBe(1);
  });

  it('does not SMS a non-critical template; marks it delivered in-app', async () => {
    devices = [];
    queued = [makeNotification({ template: 'message_received' })];
    const svc = build();
    const report = await svc.dispatchQueued();
    expect(smsSend).not.toHaveBeenCalled();
    expect(queued[0].status).toBe('delivered');
    expect(queued[0].channel).toBe('in_app');
    expect(report.delivered).toBe(1);
  });

  it('never lets the LOG push sender satisfy a critical template — it SMSes instead', async () => {
    // The log sender always resolves. Before this guard, a real build registering a
    // device token while PUSH_SENDER was still 'log' marked every critical row 'sent'
    // over push and returned before the SMS fallback — delivering nothing, including
    // ops_welfare_report (child-welfare escalation to admins).
    devices = [android('tok_abc')];
    queued = [makeNotification({ template: 'ops_welfare_report' })];
    const svc = build({ pushSenderName: 'log' });
    const report = await svc.dispatchQueued();
    expect(pushSend).not.toHaveBeenCalled();
    expect(smsSend).toHaveBeenCalledTimes(1);
    expect(queued[0].status).toBe('sent');
    expect(queued[0].channel).toBe('sms');
    expect(report.smsFallback).toBe(1);
  });

  it('still uses the log push sender for NON-critical templates (dev stays quiet)', async () => {
    devices = [android('tok_abc')];
    queued = [makeNotification({ template: 'message_received' })];
    const svc = build({ pushSenderName: 'log' });
    const report = await svc.dispatchQueued();
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(smsSend).not.toHaveBeenCalled();
    expect(report.pushed).toBe(1);
  });

  it('marks failed when a critical template has no push token and no phone', async () => {
    devices = [];
    user = { id: 'u1', phoneE164: null } as User;
    queued = [makeNotification({ template: 'dispute_opened' })];
    const svc = build();
    const report = await svc.dispatchQueued();
    expect(smsSend).not.toHaveBeenCalled();
    expect(queued[0].status).toBe('failed');
    expect(report.failed).toBe(1);
  });

  it('defers a critical SMS when the minute budget is spent — stays queued, not failed', async () => {
    devices = []; // force the SMS fallback path
    queued = [makeNotification({ template: 'session_reminder' })];
    const svc = build({ smsBudgetExhausted: true });

    const report = await svc.dispatchQueued();

    expect(smsBudget).toHaveBeenCalledWith('notification');
    expect(smsSend).not.toHaveBeenCalled();
    // Left untouched so the next sweep retries it.
    expect(queued[0].status).toBe('queued');
    expect(report.deferred).toBe(1);
    expect(report.failed).toBe(0);
    expect(report.smsFallback).toBe(0);
  });

  describe('iPhones and dead tokens', () => {
    it('reaches an iPhone once the router can, telling it which app the phone runs', async () => {
      devices = [dev('ios', 'apns_tok')];
      queued = [makeNotification({ template: 'session_reminder' })];
      const svc = build({ pushPlatforms: ['android', 'web', 'ios'] });

      const report = await svc.dispatchQueued();

      expect(report.pushed).toBe(1);
      expect(pushSend).toHaveBeenCalledWith({ token: 'apns_tok', platform: 'ios', app: 'parent' }, expect.anything());
    });

    it('names the tutor app for a tutor', async () => {
      user = { id: 'u1', phoneE164: '+233241234567', role: 'teacher' } as User;
      devices = [dev('ios', 'apns_tok')];
      queued = [makeNotification({ template: 'session_reminder' })];
      await build({ pushPlatforms: ['ios'] }).dispatchQueued();
      expect(pushSend).toHaveBeenCalledWith(expect.objectContaining({ app: 'teacher' }), expect.anything());
    });

    it('never pushes to staff, who have no mobile app', async () => {
      user = { id: 'u1', phoneE164: '+233241234567', role: 'admin' } as User;
      devices = [android('tok_staff')];
      queued = [makeNotification({ template: 'ops_stuck_session' })];
      const report = await build().dispatchQueued();
      expect(pushSend).not.toHaveBeenCalled();
      expect(report.smsFallback).toBe(1);
    });

    it('forgets a dead token and pushes to the next phone instead', async () => {
      devices = [android('tok_dead', new Date('2026-06-01T00:00:00Z')), android('tok_alive', new Date('2026-01-01T00:00:00Z'))];
      queued = [makeNotification({ template: 'session_reminder' })];
      const svc = build({
        pushImpl: async (target) => {
          if (target.token === 'tok_dead') throw new PushTokenRevoked('Unregistered');
          return { providerRef: 'push_ok' };
        },
      });

      const report = await svc.dispatchQueued();

      expect(report.pushed).toBe(1);
      expect(devices.map((d) => d.pushToken)).toEqual(['tok_alive']);
      expect(pushSend.mock.calls.map((c) => (c[0] as PushTarget).token)).toEqual(['tok_dead', 'tok_alive']);
    });

    it('keeps the device when a send merely FAILS — only a dead token is forgotten', async () => {
      devices = [android('tok_flaky')];
      queued = [makeNotification({ template: 'teacher_no_show' })];
      const report = await build({ pushThrows: true }).dispatchQueued();
      expect(devices).toHaveLength(1);
      expect(report.smsFallback).toBe(1);
    });

    it('gives up after three dead tokens and falls back to SMS', async () => {
      devices = ['a', 'b', 'c', 'd'].map((t) => android(`tok_${t}`));
      queued = [makeNotification({ template: 'teacher_no_show' })];
      const svc = build({
        pushImpl: async () => {
          throw new PushTokenRevoked('Unregistered');
        },
      });

      const report = await svc.dispatchQueued();

      expect(pushSend).toHaveBeenCalledTimes(3);
      expect(devices).toHaveLength(1);
      expect(report.smsFallback).toBe(1);
    });
  });
});
