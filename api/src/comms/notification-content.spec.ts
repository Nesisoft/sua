import { NOTIFICATION_TEMPLATES } from '@sua/shared';
import { renderNotification, whenPhrase, smsSegments, SMS_SOFT_LIMIT, lengthPhrase } from './notification-content';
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
  scheduledEnd: '2026-09-25T18:00:00Z',
  mode: 'in_person',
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

  // Measured as the gateway BILLS it, not as a character count. A 160-char
  // limit passed every one of these while seven actually billed as two
  // segments: one curly apostrophe switches the whole message to UCS-2 at 70
  // chars/segment, and `GH₵` does the same and cannot be folded away. Every
  // template is now one segment at any amount Sua will really send — the money
  // ones only by being written short enough to fit UCS-2's 70.
  it.each([...NOTIFICATION_TEMPLATES])('bills as one segment: %s', (template) => {
    const sms = renderNotification(template, RICH, NOW).sms;
    expect(sms.length).toBeLessThanOrEqual(SMS_SOFT_LIMIT);
    expect({ template, ...smsSegments(sms) }).toMatchObject({ template, segments: 1 });
  });

  // A five-figure fee is the top of Sua's real range (a term of daily SHS
  // lessons); the money copy has to stay inside one segment there too.
  it.each([...NOTIFICATION_TEMPLATES])('stays one segment on a large amount: %s', (template) => {
    const big = { ...RICH, amountMinor: 1_250_000, netMinor: 1_062_500 };
    expect({ template, ...smsSegments(renderNotification(template, big, NOW).sms) }).toMatchObject({
      template,
      segments: 1,
    });
  });

  it('folds typographic punctuation the SMS alphabet cannot carry', () => {
    // The body keeps the curly forms — only the SMS bill cares.
    const out = renderNotification('session_log_submitted', { wardName: 'Kojo' }, NOW);
    expect(out.body).toContain('\u2019');
    expect(out.sms).not.toContain('\u2019');
    expect(out.sms).toContain("Kojo's");
    expect(smsSegments(out.sms).encoding).toBe('GSM-7');
  });

  it('counts segments the way a gateway does', () => {
    expect(smsSegments('a'.repeat(160))).toEqual({ encoding: 'GSM-7', segments: 1 });
    expect(smsSegments('a'.repeat(161))).toEqual({ encoding: 'GSM-7', segments: 2 });
    // One non-GSM character re-encodes the WHOLE message, which is the trap.
    expect(smsSegments('a'.repeat(71) + '\u20B5')).toEqual({ encoding: 'UCS-2', segments: 2 });
    expect(smsSegments('\u20B5' + 'a'.repeat(60))).toEqual({ encoding: 'UCS-2', segments: 1 });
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

describe('session_reminder: mode and length', () => {
  const reminder = (extra: Record<string, unknown>) =>
    renderNotification('session_reminder', { ...RICH, ...extra }, NOW);

  it.each([
    ['in_person', 'in-person'],
    ['virtual', 'online'],
  ])('names the mode on every surface, the SMS included (%s)', (mode, word) => {
    const out = reminder({ mode });
    expect(out.body).toContain(`${word} lesson`);
    expect(out.sms).toContain(`${word} lesson`);
  });

  it('gives the length in the push and in-app text, and keeps it out of the SMS', () => {
    const out = reminder({});
    expect(out.body).toContain('for 2 hours');
    expect(out.sms).not.toMatch(/hour|minute/);
  });

  it('reads as before for a row queued without a mode or an end', () => {
    const { mode: _mode, scheduledEnd: _end, ...older } = RICH;
    const out = renderNotification('session_reminder', older, NOW);
    expect(out.body).toContain('Akosua’s lesson');
    expect(`${out.body} ${out.sms}`).not.toMatch(/in-person|online|for \d/);
  });

  it.each(['hybrid', 'constructor', '', 42, null])('does not guess at a mode it does not know (%p)', (mode) => {
    const out = reminder({ mode });
    expect(out.body).toContain('Akosua’s lesson');
    expect(`${out.body} ${out.sms}`).not.toMatch(/function|undefined|\[object/);
  });

  it('stays one GSM-7 segment at its widest', () => {
    // The longer mode word, a two-part length and a dated (not "tomorrow") time.
    const out = reminder({
      mode: 'in_person',
      scheduledStart: '2026-09-28T07:05:00Z',
      scheduledEnd: '2026-09-28T08:20:00Z',
    });
    expect(smsSegments(out.sms)).toEqual({ encoding: 'GSM-7', segments: 1 });
  });
});

describe('lengthPhrase', () => {
  const start = '2026-09-25T16:00:00Z';
  const after = (minutes: number) => new Date(Date.parse(start) + minutes * 60_000).toISOString();

  it.each([
    [60, '1 hour'],
    [120, '2 hours'],
    [45, '45 minutes'],
    [75, '1 hour 15 minutes'],
    [90, '1 hour 30 minutes'],
    [480, '8 hours'],
    [1, '1 minute'],
  ])('reads %i minutes as "%s"', (minutes, phrase) => {
    expect(lengthPhrase(start, after(minutes))).toBe(phrase);
  });

  it('is absent rather than wrong', () => {
    expect(lengthPhrase(start, start)).toBeNull();
    expect(lengthPhrase(start, after(-30))).toBeNull();
    expect(lengthPhrase(start, after(25 * 60))).toBeNull();
    expect(lengthPhrase(null, after(60))).toBeNull();
    expect(lengthPhrase(start, null)).toBeNull();
    expect(lengthPhrase(start, 'not-a-date')).toBeNull();
  });
});

describe('pushData', () => {
  const row = (payload: Record<string, unknown>): Notification =>
    ({ id: 'n1', userId: 'u1', template: 'session_reminder', payload }) as Notification;

  it('carries the payload so a tapped push can deep-link', () => {
    // It used to send only { template }, so a tap had nowhere to go.
    const data = pushData(row({ sessionId: 's1', contractId: 'c1' }));
    expect(data).toMatchObject({ template: 'session_reminder', notificationId: 'n1', sessionId: 's1', contractId: 'c1' });
  });

  it('says who it was sent to, so a tap on a shared phone is not routed into someone else’s lesson', () => {
    expect(pushData(row({})).recipientId).toBe('u1');
  });

  it('never lets a payload key overwrite what a tap is routed by', () => {
    const data = pushData(row({ template: 'x', notificationId: 'x', recipientId: 'x', sessionId: 's1' }));
    expect(data).toMatchObject({ template: 'session_reminder', notificationId: 'n1', recipientId: 'u1', sessionId: 's1' });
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

describe('payouts paid by hand and switched off', () => {
  it('says a hand payment has already been sent, in one segment even at a large amount', () => {
    const out = renderNotification('payout_paid', { amountMinor: 123_456_789, currency: 'GHS', byHand: true }, NOW);
    expect(out.body).toMatch(/has sent/);
    expect(out.body).not.toMatch(/on its way/);
    expect(smsSegments(out.sms).segments).toBe(1);
  });

  it('never gives a tutor the reason a withdrawal was cancelled', () => {
    const out = renderNotification(
      'payout_cancelled',
      { amountMinor: 5000, currency: 'GHS', reason: 'suspected fraud' },
      NOW,
    );
    expect(`${out.title} ${out.body} ${out.sms}`).not.toMatch(/fraud/);
  });

  it('tells ops how long payouts have been off, and who switched them off', () => {
    const out = renderNotification('ops_payouts_paused', { byName: 'Kwame', reason: 'checking a MoMo batch', hours: 30, waiting: 4 }, NOW);
    expect(out.body).toMatch(/Kwame/);
    expect(out.body).toMatch(/30 hours/);
    expect(out.body).toMatch(/4 withdrawal/);
    expect(smsSegments(out.sms).segments).toBe(1);
  });
});

describe('holidays', () => {
  it('names the day and the holiday, and tells the family the rest go ahead', () => {
    const out = renderNotification(
      'holiday_no_lessons',
      { date: '2026-12-25', label: 'Christmas Day', wardName: 'Kojo' },
      NOW,
    );
    expect(out.title).toBe('No lesson on Fri 25 Dec');
    expect(out.body).toBe(
      'Kojo’s lesson on Fri 25 Dec won’t take place — it’s Christmas Day, a public holiday. Your other lessons go ahead as usual.',
    );
    expect(smsSegments(out.sms).segments).toBe(1);
  });

  it('reads the date as a calendar day, never a time', () => {
    // A holiday is a day: printing "at 12:00am" would be wrong for every one.
    const out = renderNotification('holiday_lessons_restored', { date: '2027-01-01' }, NOW);
    expect(out.title).toBe('Lesson back on for Fri 1 Jan');
    expect(out.body).not.toMatch(/\d:\d\d/);
  });

  it('refuses a date that is not YYYY-MM-DD rather than printing a wrong day', () => {
    const out = renderNotification('holiday_no_lessons', { date: '25/12/2026' }, NOW);
    expect(out.title).toBe('No lesson on a public holiday');
  });
});

describe('the rest of a month paid in two halves', () => {
  it('asks for the rest, not the month, and stays one SMS segment', () => {
    const out = renderNotification('escrow_funding_due', { ...RICH, rest: true }, NOW);
    expect(out.title).toMatch(/rest/i);
    expect(out.body).toMatch(/The rest of September's lessons/);
    expect(`${out.title} ${out.body} ${out.sms}`).not.toMatch(ARTIFACTS);
    expect(smsSegments(out.sms).segments).toBe(1);
  });

  it('reads as before when it is the first payment', () => {
    const out = renderNotification('escrow_funding_due', RICH, NOW);
    expect(out.title).toBe('Payment due');
  });

  it('is readable with nothing else in the payload', () => {
    const out = renderNotification('escrow_funding_due', { rest: true }, NOW);
    expect(`${out.title} ${out.body} ${out.sms}`).not.toMatch(ARTIFACTS);
  });
});
