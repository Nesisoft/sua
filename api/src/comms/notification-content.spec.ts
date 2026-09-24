import { NOTIFICATION_TEMPLATES } from '@sua/shared';
import { renderNotification, whenPhrase, SMS_SOFT_LIMIT } from './notification-content';
import { pushData } from './notifications.service';
import type { Notification } from '../database/entities';

/**
 * These are deliberately GENERIC — they iterate every template rather than
 * asserting particular sentences, because the copy will be edited and the
 * properties must survive that. A test that pins wording breaks on every
 * rewrite and stops anyone from improving it; a test that pins "never renders
 * the word undefined to a parent" is true forever.
 */

/** Rendering time, fixed so the relative phrases are deterministic. */
const NOW = new Date('2026-09-24T09:00:00Z');

/** Every optional field absent — a row queued by an older release. */
const EMPTY: Record<string, unknown> = {};

/** A realistically awkward payload: long Ghanaian names, a four-figure amount. */
const RICH: Record<string, unknown> = {
  sessionId: '8f1c0b2e-0000-4000-8000-000000000001',
  contractId: '8f1c0b2e-0000-4000-8000-000000000002',
  scheduledStart: '2026-09-25T16:00:00Z',
  wardName: 'Akosua',
  counterpartName: 'Akosua Frimpong-Mensah',
  amountMinor: 125_000,
  netMinor: 106_250,
  currency: 'GHS',
  period: '2026-09',
  rating: 5,
  resolution: 'partial_refund',
  refundMinor: 40_000,
  reason: 'Tutor did not attend',
  note: 'Please re-upload a clearer photo of your Ghana Card.',
};

const ARTIFACTS = /undefined|null|NaN|\[object Object\]|GH₵NaN/;

describe('notification content', () => {
  it('has an entry for every template the server can send', () => {
    for (const template of NOTIFICATION_TEMPLATES) {
      const out = renderNotification(template, RICH, NOW);
      expect(out.title.length).toBeGreaterThan(0);
      expect(out.body.length).toBeGreaterThan(0);
      expect(out.sms.length).toBeGreaterThan(0);
      // The FALLBACK is what an unknown template renders. A known template
      // landing on it means the table lost an entry.
      expect(out.body).not.toBe('You have a new notification. Open Sua to see it.');
    }
  });

  // The whole reason renderers must be total. A row queued before a field
  // existed is still in the table, and a sweep can always fail to resolve a
  // name — "Akosua’s lesson" must degrade to "Your lesson", never to
  // "undefined’s lesson".
  it.each([...NOTIFICATION_TEMPLATES])('degrades cleanly with an empty payload: %s', (template) => {
    const out = renderNotification(template, EMPTY, NOW);
    for (const text of [out.title, out.body, out.sms]) {
      expect(text).not.toMatch(ARTIFACTS);
      expect(text).not.toMatch(/\s{2,}/); // a collapsed clause leaves a double space
      expect(text.trim()).toBe(text);
      expect(text).not.toMatch(/\s+[.,]/); // " ." from an empty insert
      // A capitalised pronoun mid-sentence: the generic form of lesson() is
      // "Your lesson", which reads as "has written up Your lesson." when it is
      // dropped into the middle of one. lessonMid() is the fix; this catches
      // the next person who reaches for the wrong one.
      expect(text).not.toMatch(/[a-z,] Your\b/);
    }
  });

  it.each([...NOTIFICATION_TEMPLATES])('degrades cleanly with a full payload: %s', (template) => {
    const out = renderNotification(template, RICH, NOW);
    for (const text of [out.title, out.body, out.sms]) {
      expect(text).not.toMatch(ARTIFACTS);
      expect(text).not.toMatch(/\s{2,}/);
    }
  });

  // One GSM-7 segment. Not enforced in code (truncating a safeguarding message
  // would be worse than paying for a second segment) but held here for the
  // routine traffic, which is what the SMS bill is made of.
  it.each([...NOTIFICATION_TEMPLATES])('keeps the SMS to one segment: %s', (template) => {
    expect(renderNotification(template, RICH, NOW).sms.length).toBeLessThanOrEqual(SMS_SOFT_LIMIT);
  });

  it('never renders the push title and body glued together as the SMS', () => {
    for (const template of NOTIFICATION_TEMPLATES) {
      const out = renderNotification(template, RICH, NOW);
      expect(out.sms).not.toBe(`${out.title}: ${out.body}`);
    }
  });

  it('falls back readably for a template this server does not know', () => {
    const out = renderNotification('a_template_from_a_newer_release', RICH, NOW);
    expect(out.title).toBe('Sua');
    expect(out.body).toMatch(/Open Sua/);
  });

  it('never lets a bad payload stop a send', () => {
    // A renderer that throws is a copy problem, not a delivery problem.
    const out = renderNotification('session_reminder', { scheduledStart: 'not-a-date' }, NOW);
    expect(out.body.length).toBeGreaterThan(0);
    expect(out.body).not.toMatch(ARTIFACTS);
  });
});

describe('whenPhrase', () => {
  it('reads relative to the Accra day, not UTC', () => {
    // 21:30 UTC on the 24th is still the 24th in Accra (UTC+0), so "today".
    expect(whenPhrase('2026-09-24T21:30:00Z', NOW)).toBe('today at 9:30pm');
  });

  it('says tomorrow for the next Accra day', () => {
    expect(whenPhrase('2026-09-25T16:00:00Z', NOW)).toBe('tomorrow at 4:00pm');
  });

  it('dates anything further out', () => {
    // 2026-09-28 is a Monday — checked against a calendar, not recalled.
    expect(whenPhrase('2026-09-28T07:05:00Z', NOW)).toBe('on Mon 28 Sep at 7:05am');
  });

  it('is absent rather than wrong when the time is missing or unparseable', () => {
    expect(whenPhrase(null, NOW)).toBeNull();
    expect(whenPhrase('not-a-date', NOW)).toBeNull();
  });
});

describe('pushData', () => {
  const row = (payload: Record<string, unknown>): Notification =>
    ({ id: 'n1', template: 'session_reminder', payload }) as Notification;

  it('carries the payload so a tapped push can deep-link', () => {
    // It used to send only { template }, so a tap had nowhere to go.
    const data = pushData(row({ sessionId: 's1', contractId: 'c1' }));
    expect(data).toMatchObject({ template: 'session_reminder', notificationId: 'n1', sessionId: 's1', contractId: 'c1' });
  });

  it('stringifies every value, because FCM rejects a non-string', () => {
    const data = pushData(row({ amountMinor: 12_500, viaStudent: true, nested: { a: 1 } }));
    for (const v of Object.values(data)) expect(typeof v).toBe('string');
    expect(data.amountMinor).toBe('12500');
    expect(data.nested).toBe('{"a":1}');
  });

  it('drops the keys FCM reserves, which would reject the whole message', () => {
    const data = pushData(row({ from: 'x', googleThing: 'y', gcmThing: 'z', keep: 'ok' }));
    expect(data.from).toBeUndefined();
    expect(data.googleThing).toBeUndefined();
    expect(data.gcmThing).toBeUndefined();
    expect(data.keep).toBe('ok');
  });

  it('caps a value so one free-text field cannot blow the 4KB message limit', () => {
    const data = pushData(row({ reason: 'x'.repeat(5_000) }));
    expect(data.reason.length).toBeLessThanOrEqual(256);
  });

  it('omits absent values rather than sending the string "null"', () => {
    const data = pushData(row({ a: null, b: undefined, c: 0, d: '' }));
    expect(data.a).toBeUndefined();
    expect(data.b).toBeUndefined();
    expect(data.c).toBe('0'); // zero is a value
    expect(data.d).toBe('');
  });
});
