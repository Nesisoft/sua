import { readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * `SMS_SENDER` is the one data processor a deployment can swap with an env var,
 * and the gateway it picks receives a user's mobile number and the message text.
 * So the published "Who we share data with" table has to name whichever gateway
 * is actually configured — and nothing in the code can go wrong when it does
 * not: the API works perfectly while the legal document is quietly untrue.
 *
 * `PoliciesService` warns about that at boot. This pins the other half — that
 * the gateway production runs IS disclosed — so removing it from the document
 * fails here rather than in a regulator's hands.
 */
describe('privacy policy processor disclosure', () => {
  const privacy = readFileSync(
    resolve(__dirname, '../../../docs/legal/privacy-policy.md'),
    'utf8',
  );

  it('names the SMS gateway production runs', () => {
    // `.env.production.example` and render.yaml lead with Hubtel; Arkesel is the
    // documented alternative and is NOT disclosed, which is why the boot warning
    // exists rather than the table naming every gateway we could use.
    expect(privacy).toContain('Hubtel');
  });

  it('names the payment and push processors too', () => {
    expect(privacy).toContain('Paystack');
    expect(privacy).toContain('Firebase');
  });

  it('keeps them in the section that says what each one receives', () => {
    const section = privacy.slice(privacy.indexOf('## 4. Who we share data with'));
    expect(section.slice(0, section.indexOf('## 5.'))).toContain('Hubtel');
  });
});

/**
 * The boot warning itself. Turning Sentry on is a config change that sends
 * exception messages and stack traces to a processor the policy does not name
 * — the same shape as swapping the SMS gateway — so it gets the same warning.
 */
describe('undisclosed-processor boot warning', () => {
  // Every published document at the version it declares, so the only warning
  // left to fire is the one under test.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const shared = require('@sua/shared');
  const versions = Object.fromEntries(
    shared.POLICY_TYPES.map((t: string) => [shared.POLICY_VERSION_ENV[t], shared.latestPolicyVersion(t)]),
  );

  const warningsFor = (env: Record<string, unknown>): string[] => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Logger } = require('@nestjs/common');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PoliciesService } = require('./policies.service');
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      new PoliciesService({ env: { ...versions, ...env } }).onModuleInit();
      return warn.mock.calls.map((c: unknown[]) => String(c[0]));
    } finally {
      warn.mockRestore();
    }
  };

  it('warns when Sentry is switched on, because the policy does not name it', () => {
    const warnings = warningsFor({ SMS_SENDER: 'hubtel', SENTRY_DSN: 'http://k@sentry.test/1' });
    expect(warnings.filter((w) => w.includes('Sentry'))).toHaveLength(1);
  });

  describe('Apple, for iPhone push', () => {
    const apns = { APNS_KEY_P8: 'k', APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' };
    const apple = (w: string[]) => w.filter((x) => x.includes('Apple'));

    it('warns once APNs is configured and real push is on', () => {
      expect(apple(warningsFor({ SMS_SENDER: 'hubtel', SENTRY_DSN: '', PUSH_SENDER: 'fcm', ...apns }))).toHaveLength(1);
    });

    it('stays quiet while iPhones are not pushed to', () => {
      // No keys, or push not live: nothing reaches Apple.
      expect(apple(warningsFor({ SMS_SENDER: 'hubtel', SENTRY_DSN: '', PUSH_SENDER: 'fcm', APNS_KEY_P8: '', APNS_KEY_ID: '', APNS_TEAM_ID: '' }))).toEqual([]);
      expect(apple(warningsFor({ SMS_SENDER: 'hubtel', SENTRY_DSN: '', PUSH_SENDER: 'log', ...apns }))).toEqual([]);
    });
  });

  it('stays quiet while Sentry is off', () => {
    expect(warningsFor({ SMS_SENDER: 'hubtel', SENTRY_DSN: '' })).toEqual([]);
  });

  it('still warns about an undisclosed SMS gateway', () => {
    const warnings = warningsFor({ SMS_SENDER: 'arkesel', SENTRY_DSN: '' });
    expect(warnings.filter((w) => w.includes('Arkesel'))).toHaveLength(1);
  });
});
