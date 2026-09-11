import { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { Notification, User, UserDevice } from '../database/entities';
import { NotificationsService } from './notifications.service';
import type { PushSender } from './push/push-sender';
import type { SmsSender } from './sms/sms-sender';
import type { SmsRateLimiter } from './sms/sms-rate-limiter';

/**
 * Unit coverage for the notification fan-out (Phase 6): push primary, SMS
 * fallback for critical templates, in-app delivery for the rest. Repos + senders
 * are hand-rolled fakes so the routing logic is tested in isolation.
 */
describe('NotificationsService.dispatchQueued', () => {
  let queued: Notification[];
  let device: UserDevice | null;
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

  function build(
    opts: { pushThrows?: boolean; smsBudgetExhausted?: boolean; pushSenderName?: string } = {},
  ): NotificationsService {
    const notifRepo = {
      find: jest.fn(async () => queued),
      save: jest.fn(async (n: Notification) => n),
    } as unknown as Repository<Notification>;
    const deviceRepo = {
      findOne: jest.fn(async () => device),
    } as unknown as Repository<UserDevice>;
    const userRepo = {
      findOne: jest.fn(async () => user),
    } as unknown as Repository<User>;
    pushSend = opts.pushThrows
      ? jest.fn(async () => {
          throw new Error('fcm down');
        })
      : jest.fn(async () => ({ providerRef: 'push_1' }));
    smsSend = jest.fn(async () => ({ providerRef: 'sms_1' }));
    const push: PushSender = { name: opts.pushSenderName ?? 'fake', send: pushSend };
    const sms: SmsSender = { name: 'fake', send: smsSend };
    const config = { env: { NOTIFICATION_DISPATCH_BATCH_SIZE: 100 } } as AppConfigService;
    smsBudget = jest.fn(async () => opts.smsBudgetExhausted !== true);
    const rate = { tryConsume: smsBudget } as unknown as SmsRateLimiter;
    return new NotificationsService(notifRepo, deviceRepo, userRepo, push, sms, rate, config);
  }

  beforeEach(() => {
    device = null;
    user = { id: 'u1', phoneE164: '+233241234567' } as User;
  });

  it('delivers via push when the recipient has a device token', async () => {
    device = { pushToken: 'tok_abc' } as UserDevice;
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
    device = null;
    queued = [makeNotification({ template: 'session_reminder' })];
    const svc = build();
    const report = await svc.dispatchQueued();
    expect(smsSend).toHaveBeenCalledTimes(1);
    expect(queued[0].status).toBe('sent');
    expect(queued[0].channel).toBe('sms');
    expect(report.smsFallback).toBe(1);
  });

  it('falls back to SMS when the push send throws (critical template)', async () => {
    device = { pushToken: 'tok_abc' } as UserDevice;
    queued = [makeNotification({ template: 'teacher_no_show' })];
    const svc = build({ pushThrows: true });
    const report = await svc.dispatchQueued();
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(smsSend).toHaveBeenCalledTimes(1);
    expect(report.smsFallback).toBe(1);
  });

  it('does not SMS a non-critical template; marks it delivered in-app', async () => {
    device = null;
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
    device = { pushToken: 'tok_abc' } as UserDevice;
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
    device = { pushToken: 'tok_abc' } as UserDevice;
    queued = [makeNotification({ template: 'message_received' })];
    const svc = build({ pushSenderName: 'log' });
    const report = await svc.dispatchQueued();
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(smsSend).not.toHaveBeenCalled();
    expect(report.pushed).toBe(1);
  });

  it('marks failed when a critical template has no push token and no phone', async () => {
    device = null;
    user = { id: 'u1', phoneE164: null } as User;
    queued = [makeNotification({ template: 'dispute_opened' })];
    const svc = build();
    const report = await svc.dispatchQueued();
    expect(smsSend).not.toHaveBeenCalled();
    expect(queued[0].status).toBe('failed');
    expect(report.failed).toBe(1);
  });

  it('defers a critical SMS when the minute budget is spent — stays queued, not failed', async () => {
    device = null; // force the SMS fallback path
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
});
