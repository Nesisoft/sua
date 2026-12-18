/**
 * Renders a queued notification (template + payload) into the human-readable
 * text used for push and SMS.
 *
 * The payload is the point. Every row already carries the facts a person needs
 * — `scheduledStart` on a reminder, `amountMinor` on a payment, `wardName` and
 * `counterpartName` on a lesson — and this used to be a table of static strings
 * that threw all of it away, so a reminder read "You have a Sua session coming
 * up soon" with no time, no child and no tutor, to everyone, forever.
 *
 * Three surfaces, three shapes:
 *  - `title`/`body` — the push banner. Two short lines.
 *  - `sms`          — ONE sentence, written for SMS. Deliberately not the push
 *                     title and body glued with a colon, which is what an SMS
 *                     used to be. Kept under SMS_SOFT_LIMIT so a reminder is a
 *                     single billed segment.
 *  - the stored payload itself — what the in-app inbox renders from.
 *
 * Every renderer MUST degrade when a field is absent: rows queued before a field
 * existed are still in the table, and a sweep can always fail to resolve a name.
 * A renderer that assumes its payload is complete produces "undefined's lesson".
 */
import { formatMinor, SESSION_MODES, type NotificationTemplate, type SessionMode } from '@sua/shared';

export interface RenderedNotification {
  title: string;
  body: string;
  /** One sentence for SMS — see the note above. */
  sms: string;
}

/**
 * A single GSM-7 SMS segment is 160 septets; past that the gateway bills per
 * 153. But ONE character outside the GSM-7 alphabet switches the whole message
 * to UCS-2, which is **70 characters** per segment — so a character count is
 * not the budget, the encoding is.
 *
 * This bit us: the copy uses a curly apostrophe (U+2019) for "Kojo's lesson",
 * which is not in GSM-7, so a 93-character reminder was billing as TWO
 * segments while a 160-character limit reported it as comfortably inside.
 * `toGsm7` below is the fix — see it for what is and is not recoverable.
 */
export const SMS_SOFT_LIMIT = 160;

/** GSM 03.38 basic alphabet. Anything outside it (plus GSM_EXT) forces UCS-2. */
const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
/** Representable, but each costs two septets. */
const GSM_EXT = '^{}\\[~]|€';

/**
 * Typographic punctuation the copy uses freely → its GSM-7 equivalent.
 *
 * Applied to the SMS string only. Push and in-app render Unicode perfectly
 * well and the curly forms look better there; it is only the SMS bill that
 * cares. Doing it here rather than asking every copy author to remember which
 * apostrophe to type is the whole point.
 *
 * NOT recoverable: `GH₵` (U+20B5) has no GSM-7 equivalent, so any message
 * naming an amount is UCS-2 and capped at 70 characters per segment. That is
 * accepted — money messages are low-volume and worth two segments — but it is
 * why `smsSegments` below, not a character count, is what the tests assert.
 */
const GSM_FOLD: Array<[RegExp, string]> = [
  [/[\u2018\u2019\u201B]/g, "'"],
  [/[\u201C\u201D]/g, '"'],
  [/[\u2013\u2014]/g, '-'],
  [/\u2026/g, '...'],
  [/\u00A0/g, ' '],
];

export function toGsm7(text: string): string {
  let out = text;
  for (const [re, to] of GSM_FOLD) out = out.replace(re, to);
  return out;
}

/** What the gateway will actually bill for this message. */
export function smsSegments(text: string): { encoding: 'GSM-7' | 'UCS-2'; segments: number } {
  let septets = 0;
  let gsm = true;
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) septets += 1;
    else if (GSM_EXT.includes(ch)) septets += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) return { encoding: 'GSM-7', segments: septets <= 160 ? 1 : Math.ceil(septets / 153) };
  // UCS-2 counts UTF-16 code units: 70 for a single part, 67 when concatenated.
  const units = text.length;
  return { encoding: 'UCS-2', segments: units <= 70 ? 1 : Math.ceil(units / 67) };
}

/** Ghana is UTC+0 year-round. Named explicitly so a UTC server cannot drift. */
const TZ = 'Africa/Accra';

export type NotificationPayload = Record<string, unknown>;

// --- payload readers -------------------------------------------------------
// Deliberately total: anything missing or of the wrong type reads as absent,
// because a payload is data written by an older release, not a contract.

function str(p: NotificationPayload, key: string): string | null {
  const v = p[key];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function num(p: NotificationPayload, key: string): number | null {
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Money in the payload's own currency, defaulting to GHS. */
function money(p: NotificationPayload, key = 'amountMinor'): string | null {
  const minor = num(p, key);
  if (minor === null) return null;
  try {
    return formatMinor(minor, str(p, 'currency') ?? 'GHS');
  } catch {
    return null; // a non-integer or unknown currency is not worth failing a send over
  }
}

function parts(d: Date, opts: Intl.DateTimeFormatOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...opts }).formatToParts(d)) {
    out[part.type] = part.value;
  }
  return out;
}

/** '4:00pm' in Accra. */
function clock(d: Date): string {
  const p = parts(d, { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${p.hour}:${p.minute}${(p.dayPeriod ?? '').toLowerCase().replace(/\s/g, '')}`;
}

/** The Accra calendar day, as YYYY-MM-DD, so "today" means today in Ghana. */
function accraDay(d: Date): string {
  const p = parts(d, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${p.year}-${p.month}-${p.day}`;
}

/**
 * 'today at 4:00pm' / 'tomorrow at 4:00pm' / 'on Fri 25 Sep at 4:00pm'.
 *
 * Relative to the Accra day, not to UTC: a 9pm lesson is still "today" for the
 * family reading it, which is the whole reason a reminder has a time in it.
 */
export function whenPhrase(iso: string | null, now: Date = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const today = accraDay(now);
  const day = accraDay(at);
  if (day === today) return `today at ${clock(at)}`;
  const tomorrow = accraDay(new Date(now.getTime() + 86_400_000));
  if (day === tomorrow) return `tomorrow at ${clock(at)}`;
  const p = parts(at, { weekday: 'short', day: 'numeric', month: 'short' });
  // en-GB abbreviates September as 'Sept'; three letters everywhere reads
  // evenly and saves a character in an SMS.
  return `on ${p.weekday} ${p.day} ${p.month.replace(/\.$/, '').slice(0, 3)} at ${clock(at)}`;
}

/**
 * "Kojo's lesson" when we know the child, else "Your lesson".
 *
 * Two forms because the generic fallback carries a pronoun: used mid-sentence,
 * `lesson()` reads "has written up Your lesson." Use `lessonMid()` anywhere the
 * phrase is not the first words of a sentence.
 */
function lesson(p: NotificationPayload): string {
  const ward = str(p, 'wardName');
  return ward ? `${ward}’s lesson` : 'Your lesson';
}

function lessonMid(p: NotificationPayload): string {
  const ward = str(p, 'wardName');
  return ward ? `${ward}’s lesson` : 'your lesson';
}

/** How the lesson happens, in the words a family uses. */
const MODE_WORD: Record<SessionMode, string> = { in_person: 'in-person', virtual: 'online' };

/**
 * 'in-person' / 'online', or null for anything else. Looked up through
 * SESSION_MODES rather than `mode in MODE_WORD`, because `'constructor' in {}`
 * is true and a payload value is never trusted to be a known mode.
 */
function modeWord(p: NotificationPayload): string | null {
  const mode = str(p, 'mode');
  return mode && (SESSION_MODES as readonly string[]).includes(mode) ? MODE_WORD[mode as SessionMode] : null;
}

/** "Kojo’s online lesson", or exactly `lesson()` when the mode is unknown. */
function lessonWithMode(p: NotificationPayload): string {
  const kind = modeWord(p);
  if (!kind) return lesson(p);
  const ward = str(p, 'wardName');
  return ward ? `${ward}’s ${kind} lesson` : `Your ${kind} lesson`;
}

/**
 * "2 hours", "45 minutes", "1 hour 15 minutes" from the scheduled start and end,
 * or null. Refuses an end at or before the start, or more than a day after it,
 * rather than telling a family a wrong length.
 */
export function lengthPhrase(startIso: string | null, endIso: string | null): string | null {
  if (!startIso || !endIso) return null;
  const minutes = Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const bits: string[] = [];
  if (hours) bits.push(`${hours} hour${hours === 1 ? '' : 's'}`);
  if (rest) bits.push(`${rest} minute${rest === 1 ? '' : 's'}`);
  return bits.join(' ');
}

/** " with Kofi Mensah", or nothing. The counterpart is per-recipient. */
function withWhom(p: NotificationPayload): string {
  const name = str(p, 'counterpartName');
  return name ? ` with ${name}` : '';
}

/**
 * 'Thu 25 Dec' from a 'YYYY-MM-DD' calendar date, or null.
 *
 * A holiday is a DAY, not an instant, so it is read as the Accra calendar day
 * it names rather than through `whenPhrase`, which would print a time.
 */
function dayPhrase(p: NotificationPayload, key = 'date'): string | null {
  const day = str(p, key);
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return null;
  const d = parts(at, { weekday: 'short', day: 'numeric', month: 'short' });
  return `${d.weekday} ${d.day} ${d.month.replace(/\.$/, '').slice(0, 3)}`;
}

/** 'Thu 4 Dec', in Accra, from an ISO timestamp — for a deadline. */
function deadlineDay(p: NotificationPayload, key = 'deadline'): string | null {
  const iso = str(p, key);
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const d = parts(at, { weekday: 'short', day: 'numeric', month: 'short' });
  return `${d.weekday} ${d.day} ${d.month.replace(/\.$/, '').slice(0, 3)}`;
}

/** 'September' from a 'YYYY-MM' billing period. */
function monthName(p: NotificationPayload): string | null {
  const period = str(p, 'period');
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return null;
  const [y, m] = period.split('-').map(Number);
  return parts(new Date(Date.UTC(y, m - 1, 1)), { month: 'long' }).month ?? null;
}

// --- the table -------------------------------------------------------------

/**
 * A template renders either to fixed text or, where the payload carries facts
 * worth saying, to a function of it.
 *
 * Typed as a Record over NotificationTemplate on purpose: a template the server
 * can send with no entry here FAILS TO COMPILE, rather than silently falling
 * back to "You have a new notification". Same structural guard the admin
 * scheduler catalogue uses.
 */
type Renderer = RenderedNotification | ((p: NotificationPayload, now: Date) => RenderedNotification);

const TEMPLATES: Record<NotificationTemplate, Renderer> = {
  // --- sessions ------------------------------------------------------------
  // The time was ALWAYS in the payload (notifyBoth has passed scheduledStart
  // since Phase 3) and this table threw it away. That is the reported bug.
  //
  // The MODE goes on every surface, SMS included: it can change after booking
  // (a mode change amendment flips every future session) and siblings on one
  // contract can differ, and it decides whether a family needs to be at home or
  // at a screen. SMS is what many families actually read (push reaches Android
  // only). 'in-person'/'online' are GSM-7, so a typical reminder stays one
  // segment; a name with a non-GSM letter (Akan ɛ, ɔ) already made the message
  // UCS-2 at 70 characters a segment, and with the mode it can reach two. That
  // cost is accepted: a family at the wrong place costs a lesson.
  //
  // The LENGTH stays out of the SMS: it is the one fact a family can do without
  // on a text, and it is what would push a typical reminder over one segment.
  session_reminder: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    const length = lengthPhrase(str(p, 'scheduledStart'), str(p, 'scheduledEnd'));
    const what = `${lessonWithMode(p)}${withWhom(p)}`;
    return {
      title: 'Lesson reminder',
      body: when ? `${what} is ${when}${length ? `, for ${length}` : ''}.` : `${what} is coming up soon.`,
      sms: when ? `Sua: ${what} is ${when}.` : `Sua: ${what} is coming up soon.`,
    };
  },
  // To the TUTOR in place of the reminder: Sua does not create meeting rooms, so
  // a virtual lesson with no link simply cannot happen. (This template had no
  // entry at all until now — it rendered as "You have a new notification".)
  meeting_link_missing: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    return {
      title: 'Add your meeting link',
      body: when
        ? `Your online lesson ${when} has no meeting link yet. Add one so the family can join.`
        : 'Your next online lesson has no meeting link yet. Add one so the family can join.',
      sms: when
        ? `Sua: your online lesson ${when} still has no meeting link. Add it in the app so the family can join.`
        : 'Sua: your next online lesson still has no meeting link. Add it in the app so the family can join.',
    };
  },
  // The in-person mirror, to the PARENT: without a pin the tutor has nowhere to go.
  lesson_location_needed: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    return {
      title: 'Add your lesson location',
      body: when
        ? `Your tutor needs to know where to come for ${lessonMid(p)} ${when}.`
        : 'Your tutor needs to know where to come for your in-person lessons.',
      sms: when
        ? `Sua: your tutor needs the address for ${lessonMid(p)} ${when}. Add it in the app.`
        : 'Sua: your tutor needs the address for your in-person lessons. Add it in the app.',
    };
  },
  // The tutor went, found the right building, and says the pin is wrong. To the
  // PARENT, who is the only one who can change it.
  lesson_location_suggested: () => ({
    title: 'Your tutor suggested a better spot',
    body: 'They have been there and think the pin is slightly off. Check their suggestion and accept it if it looks right.',
    sms: 'Sua: your tutor suggests a correction to your lesson location. Open the app to accept or decline it.',
  }),
  // Closing the loop, to the TUTOR. A correction that silently vanishes leaves
  // them unable to tell "pending" from "refused" — and they are the one who has
  // to find the door again next week.
  lesson_location_suggestion_approved: () => ({
    title: 'Your correction was accepted',
    body: 'The family accepted your suggested spot. Directions now point there.',
    sms: 'Sua: the family accepted your corrected lesson location.',
  }),
  lesson_location_suggestion_rejected: () => ({
    title: 'Your correction was not used',
    body: 'The family kept their original spot. Give them a call if you still cannot find it.',
    sms: 'Sua: the family kept their original lesson location.',
  }),
  teacher_late: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    return {
      title: 'Tutor running late',
      body: when
        ? `Nobody has checked in for ${lessonMid(p)} ${when} yet.`
        : `Nobody has checked in for ${lessonMid(p)} yet.`,
      sms: when
        ? `Sua: nobody has checked in for ${lessonMid(p)} ${when} yet.`
        : `Sua: nobody has checked in for ${lessonMid(p)} yet.`,
    };
  },
  teacher_no_show: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    return {
      title: 'Lesson did not start',
      body: when
        ? `${lesson(p)} ${when} was never checked in. You will not be charged for it.`
        : `${lesson(p)} was never checked in. You will not be charged for it.`,
      sms: when
        ? `Sua: ${lesson(p)} ${when} was never checked in. You will not be charged for it.`
        : `Sua: ${lesson(p)} was never checked in. You will not be charged for it.`,
    };
  },
  // Sent to BOTH parties, so deliberately neutral about whose fault it was —
  // the ruling on that is the contested-no-access dispute flow, not this line.
  session_no_access: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    return {
      title: 'Lesson could not go ahead',
      body: when
        ? `${lesson(p)} ${when} could not go ahead — the tutor arrived but could not start.`
        : `${lesson(p)} could not go ahead — the tutor arrived but could not start.`,
      sms: when
        ? `Sua: ${lesson(p)} ${when} could not go ahead. Open Sua if that is not right.`
        : `Sua: ${lesson(p)} could not go ahead. Open Sua if that is not right.`,
    };
  },
  session_log_submitted: (p) => ({
    title: 'Lesson write-up ready',
    body: `Your tutor has written up ${lessonMid(p)}.`,
    sms: `Sua: your tutor has written up ${lessonMid(p)}. Open Sua to read it.`,
  }),
  session_cancelled: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    return {
      title: 'Lesson cancelled',
      body: when ? `${lesson(p)} ${when} has been cancelled.` : `${lesson(p)} has been cancelled.`,
      sms: when
        ? `Sua: ${lesson(p)} ${when} has been cancelled.`
        : `Sua: ${lesson(p)} has been cancelled.`,
    };
  },
  session_resolved_no_log: (p) => ({
    title: 'A lesson has been reviewed by Sua',
    body: `${lesson(p)} had no write-up and has been confirmed as taught. If it did not go ahead, tell us now.`,
    sms: `Sua: ${lesson(p)} had no write-up and has been confirmed as taught. Open Sua now if that is wrong.`,
  }),
  ward_opened_session: (p) => ({
    title: 'Lesson opened',
    body: `${lesson(p)} was opened from your child’s paired device.`,
    sms: `Sua: ${lesson(p)} was opened from your child’s paired device.`,
  }),
  ward_joined_session: (p) => ({
    title: 'Your child joined',
    body: `${lesson(p)} was joined from your child’s own device.`,
    sms: `Sua: ${lesson(p)} was joined from your child’s own device.`,
  }),

  // --- money in (parent) ---------------------------------------------------
  payment_received: (p) => {
    const amt = money(p);
    return {
      title: 'Payment received',
      body: amt
        ? `We have received your ${amt}. It is held safely and released to your tutor only after each lesson is delivered.`
        : 'We have received your payment. It is held safely and released to your tutor only after each lesson is delivered.',
      sms: amt
        ? `Sua: ${amt} received. Held safely until each lesson is delivered.`
        : 'Sua: payment received. Held safely until each lesson is delivered.',
    };
  },
  escrow_funding_due: (p) => {
    const amt = money(p);
    const month = monthName(p);
    const forMonth = month ? ` for ${month}` : '';
    // The rest of a month paid in two halves (decision 2026-11).
    if (p.rest === true) {
      return {
        title: 'The rest is due',
        body: amt
          ? `The rest of ${month ? `${month}'s` : "this month's"} lessons, ${amt}, is due. Lessons only go ahead once they are paid for — pay in the app before the next one.`
          : `The rest of ${month ? `${month}'s` : "this month's"} lessons is due. Lessons only go ahead once they are paid for.`,
        sms: amt
          ? `Sua: ${amt} still due${forMonth}. Pay in the Sua app.`
          : `Sua: the rest of your lessons${forMonth} is due. Pay in the Sua app.`,
      };
    }
    return {
      title: 'Payment due',
      body: amt
        ? `${amt} is due${forMonth}. Lessons only go ahead once they are paid for — pay in the app before the first one.`
        : `Your next month of lessons${forMonth} is due. Lessons only go ahead once they are paid for.`,
      sms: amt
        ? `Sua: ${amt} due${forMonth}. Pay in the Sua app.`
        : `Sua: next month's lessons${forMonth} are due. Pay in the Sua app.`,
    };
  },
  escrow_overdue: (p) => {
    const amt = money(p);
    const month = monthName(p);
    const forMonth = month ? ` for ${month}` : '';
    return {
      title: 'Payment overdue',
      body: amt
        ? `${amt}${forMonth} is overdue. Lessons only go ahead once they are paid for, so please pay before the next one.`
        : `This month${forMonth} has not been paid for. Lessons only go ahead once they are paid for.`,
      sms: amt
        ? `Sua: ${amt}${forMonth} is overdue. Pay in the Sua app.`
        : `Sua: this month${forMonth} is unpaid. Pay in the Sua app.`,
    };
  },
  escrow_balance_due: (p) => {
    const amt = money(p);
    const month = monthName(p);
    const ofMonth = month ? `${month}` : 'an earlier month';
    return {
      title: `${month ? month : 'An earlier month'} still has a balance`,
      body: amt
        ? `${amt} is still owed for lessons already taught in ${ofMonth}. Your tutor is paid for them once it is settled. Pay it in the app.`
        : `Some lessons already taught in ${ofMonth} are not paid for yet. Your tutor is paid for them once it is settled. Pay in the app.`,
      // One SMS segment: `GH₵` forces UCS-2, which allows 70 characters.
      sms: amt
        ? `Sua: ${amt} owed for ${month ? `${month} lessons` : 'earlier lessons'}. Pay in the Sua app.`
        : `Sua: ${month ? `${month} lessons are` : 'earlier lessons are'} not fully paid. Pay in the Sua app.`,
    };
  },
  sessions_paused_unpaid: (p) => {
    const month = monthName(p);
    const forMonth = month ? ` for ${month}` : '';
    return {
      title: 'Lessons paused — payment needed',
      body: `Your child’s lessons are paused until${forMonth ? forMonth.replace(' for', '') : ' this month'} is paid for. Pay in the app and they resume straight away.`,
      sms: `Sua: lessons are paused until${forMonth ? forMonth.replace(' for', '') : ' this month'} is paid for. Pay in the app and they resume straight away.`,
    };
  },
  holiday_no_lessons: (p) => {
    const day = dayPhrase(p);
    const label = str(p, 'label');
    const why = label ? `it’s ${label}, a public holiday` : 'it’s a public holiday';
    return {
      title: day ? `No lesson on ${day}` : 'No lesson on a public holiday',
      body: day
        ? `${lesson(p)} on ${day} won’t take place — ${why}. Your other lessons go ahead as usual.`
        : `${lesson(p)} on the coming public holiday won’t take place. Your other lessons go ahead as usual.`,
      sms: day ? `Sua: no lesson on ${day} — ${why}.` : 'Sua: no lesson on the coming public holiday.',
    };
  },
  holiday_lessons_restored: (p) => {
    const day = dayPhrase(p);
    return {
      title: day ? `Lesson back on for ${day}` : 'Lesson back on the timetable',
      body: day
        ? `${lesson(p)} on ${day} is back on the timetable — it is no longer a holiday on Sua.`
        : `${lesson(p)} is back on the timetable — the holiday has been removed.`,
      sms: day ? `Sua: ${lessonMid(p)} on ${day} is back on.` : `Sua: ${lessonMid(p)} is back on.`,
    };
  },
  sessions_resumed: {
    title: 'Lessons resumed',
    body: 'Your Sua lessons have resumed and will continue as scheduled.',
    sms: 'Sua: your lessons have resumed and will continue as scheduled.',
  },

  // --- money out (tutor) ---------------------------------------------------
  session_earned: (p) => {
    const net = money(p, 'netMinor');
    return {
      title: 'Lesson paid',
      body: net
        ? `${net} has been added to your wallet for a lesson you delivered.`
        : 'A lesson has been confirmed and your share is now in your wallet.',
      sms: net
        ? `Sua: ${net} added to your wallet for a lesson you delivered.`
        : 'Sua: a lesson is confirmed and your share is now in your wallet.',
    };
  },
  payout_paid: (p) => {
    const amt = money(p);
    if (p?.byHand === true) {
      // Sent by a person from Sua's own MoMo number, so it has already left.
      return {
        title: 'Withdrawal sent',
        body: amt
          ? `Sua has sent ${amt} to your mobile money.`
          : 'Sua has sent your withdrawal to your mobile money.',
        sms: amt ? `Sua: we have sent ${amt} to your mobile money.` : 'Sua: we have sent your withdrawal to your mobile money.',
      };
    }
    return {
      title: 'Withdrawal sent',
      body: amt
        ? `${amt} is on its way to your mobile money. It can take a few minutes to arrive.`
        : 'Your withdrawal is on its way to your mobile money.',
      sms: amt
        ? `Sua: ${amt} is on its way to your mobile money.`
        : 'Sua: your withdrawal is on its way to your mobile money.',
    };
  },
  payout_failed: (p) => {
    const amt = money(p);
    return {
      title: 'Withdrawal failed',
      body: amt
        ? `Your ${amt} withdrawal could not be sent. Check your mobile money number — your balance is safe and you can try again.`
        : 'Your withdrawal could not be sent. Check your mobile money number — your balance is safe.',
      sms: amt
        ? `Sua: ${amt} withdrawal failed. Check your MoMo number in the app.`
        : 'Sua: your withdrawal failed. Check your MoMo number in the app.',
    };
  },
  // The reason is internal (it can be about fraud), so this never gives one.
  payout_cancelled: (p) => {
    const amt = money(p);
    return {
      title: 'Withdrawal cancelled',
      body: amt
        ? `Your ${amt} withdrawal was cancelled and the money is back in your Sua balance. Contact Sua if you have questions.`
        : 'Your withdrawal was cancelled and the money is back in your Sua balance. Contact Sua if you have questions.',
      sms: amt
        ? `Sua: ${amt} withdrawal cancelled. It is back in your balance.`
        : 'Sua: your withdrawal was cancelled. The money is back in your balance.',
    };
  },
  // Sua sends refunds by manual mobile money, so this must NOT promise a time.
  refund_owed: (p) => {
    const amt = money(p);
    return {
      title: 'A refund is on its way',
      body: amt
        ? `Sua owes you ${amt} and our team is sending it to your mobile money. You do not need to do anything.`
        : 'Sua owes you a refund and our team is sending it to your mobile money.',
      sms: amt
        ? `Sua: we owe you ${amt} and are sending it to your mobile money.`
        : 'Sua: we owe you a refund and are sending it to your mobile money.',
    };
  },
  refund_paid: (p) => {
    const amt = money(p);
    return {
      title: 'Refund sent',
      body: amt
        ? `Your ${amt} refund has been sent to your mobile money. It can take a few minutes to arrive.`
        : 'Your refund has been sent to your mobile money.',
      sms: amt
        ? `Sua: your ${amt} refund has been sent to your mobile money.`
        : 'Sua: your refund has been sent to your mobile money.',
    };
  },

  // --- booking, contract, verification --------------------------------------
  // `audience` says who is reading: only the family has anything to pay.
  booking_matched: (p) =>
    str(p, 'audience') === 'parent'
      ? {
          title: 'You have been matched',
          body: 'Your tutoring arrangement is confirmed. Lessons go ahead once they are paid for — open the app to see the schedule and pay for the first month.',
          sms: 'Sua: your tutoring arrangement is confirmed. Pay for the first month in the Sua app before the first lesson.',
        }
      : {
          title: 'You have been matched',
          body: 'A Sua tutoring arrangement has been confirmed. Open the app to see the schedule and who you will be working with.',
          sms: 'Sua: your tutoring arrangement is confirmed. Open Sua to see the schedule and who you are matched with.',
        },
  booking_rejected: {
    title: 'We could not match you',
    body: 'Sua could not find a suitable tutor for your booking. Your booking fee is credited to your account for your next booking.',
    sms: 'Sua: we could not find a suitable tutor. Your booking fee is credited for your next booking.',
  },
  // A lesson still unpaid LESSON_PAYMENT_CUTOFF_HOURS before it starts is called
  // off (decision 2026-11). The tutor must not travel; the family learns what to
  // do and when the arrangement ends if they do nothing.
  lesson_called_off_unpaid: (p, now) => {
    const when = whenPhrase(str(p, 'scheduledStart'), now);
    const at = when ? ` ${when}` : '';
    if (str(p, 'audience') === 'teacher') {
      return {
        title: 'Lesson called off — not paid for',
        body: `${lesson(p)}${at} is called off because it has not been paid for. Please don’t travel. If the family pays, the next lesson goes ahead as normal.`,
        sms: `Sua: ${lessonMid(p).replace(/^your/, 'the')}${at} is off - not paid for. Please don't travel.`,
      };
    }
    const ends = dayPhrase(p, 'endsOn');
    return {
      title: 'Lesson called off — payment needed',
      body: `${lesson(p)}${at} won’t go ahead because it wasn’t paid for in time. Pay in the app and the next lesson goes ahead.${ends ? ` If nothing is paid by ${ends}, the arrangement ends and any money left is refunded.` : ''}`,
      sms: `Sua: ${lessonMid(p)}${at} is off - not paid for. Pay in the app for the next one.${ends ? ` Ends ${ends} if unpaid.` : ''}`,
    };
  },
  contract_ended_unpaid: (p) =>
    str(p, 'audience') === 'teacher'
      ? {
          title: 'Arrangement ended',
          body: 'A tutoring arrangement has ended because its lessons were not paid for. You will still be paid for every lesson you taught.',
          sms: 'Sua: an arrangement ended because its lessons were not paid for. You will be paid for every lesson you taught.',
        }
      : {
          title: 'Arrangement ended — not paid for',
          body: 'Your tutoring arrangement has ended because its lessons were not paid for. Any money left in it is being refunded to you. You can book again any time.',
          sms: 'Sua: your arrangement ended because its lessons were not paid for. Any money left is being refunded.',
        },
  // A rolling arrangement reaching the end date someone chose for it.
  contract_ended: (p) =>
    str(p, 'audience') === 'teacher'
      ? {
          title: 'Arrangement finished',
          body: 'A tutoring arrangement has reached the end date chosen for it. You will still be paid for every lesson you taught.',
          sms: 'Sua: an arrangement has finished. You will be paid for every lesson you taught.',
        }
      : {
          title: 'Arrangement finished',
          body: 'Your tutoring arrangement has reached the end date chosen for it. Any money not used is being refunded to you.',
          sms: 'Sua: your arrangement has finished. Any money not used is being refunded.',
        },
  // To the OTHER party when someone chooses to stop after this month.
  contract_stopping: (p) => {
    const who = str(p, 'counterpartName') ?? 'The other party';
    const day = dayPhrase(p, 'endDate');
    const until = day ? `after ${day}` : 'at the end of this month';
    return {
      title: 'Arrangement stopping',
      body: `${who} has chosen to stop the arrangement ${until}. Lessons carry on until then${str(p, 'audience') === 'parent' ? ', and any money not used is refunded' : ''}.`,
      sms: `Sua: ${who} is stopping the arrangement ${until}. Lessons carry on until then.`,
    };
  },
  contract_stop_withdrawn: (p) => {
    const who = str(p, 'counterpartName') ?? 'The other party';
    return {
      title: 'Arrangement carrying on',
      body: `${who} has decided to carry on. The arrangement continues month to month as before.`,
      sms: `Sua: ${who} has decided to carry on. Your arrangement continues as before.`,
    };
  },
  contract_cancelled: {
    title: 'Arrangement ended',
    body: 'A Sua tutoring arrangement has been cancelled. Any money held for lessons not delivered is being returned.',
    sms: 'Sua: a tutoring arrangement has been cancelled. Money held for lessons not delivered is being returned.',
  },
  amendment_proposed: {
    title: 'Change proposed',
    body: 'The other party has proposed a change to your arrangement. It only takes effect once you agree.',
    sms: 'Sua: a change to your arrangement has been proposed. Open Sua to accept or decline it.',
  },
  amendment_responded: {
    title: 'Change reviewed',
    body: 'Your proposed change has been reviewed. Open Sua to see the outcome.',
    sms: 'Sua: your proposed change has been reviewed. Open Sua to see the outcome.',
  },
  // Transparency, not an alarm — the parent agreed to in-person lessons, so the
  // disclosure is expected, but it is never made silently.
  contact_shared: {
    title: 'Your tutor can now find you',
    body: 'Your lesson location and phone number are now visible to your assigned tutor, for as long as the arrangement runs.',
    sms: 'Sua: your lesson location and phone number are now visible to your assigned tutor.',
  },
  verification_approved: {
    title: 'You are verified',
    body: 'Your Sua tutor profile has been approved. Set your levels, rates and weekly availability so families can find you.',
    sms: 'Sua: you are verified. Set your levels, rates and availability in the app so families can find you.',
  },
  verification_reopened: {
    title: 'Your application is being reviewed again',
    body: 'An admin has reopened your verification. You do not need to re-apply — we will be in touch with the outcome.',
    sms: 'Sua: your application is being reviewed again. You do not need to re-apply.',
  },
  // Decision 6B. Only an approved tutor gets these, and the wording says the
  // one consequence that matters to them (new families stop finding them) and
  // the one that matters to families (booked lessons carry on).
  child_safety_resign_needed: (p) => {
    const by = deadlineDay(p);
    return {
      title: 'Please re-sign the Child Safety policy',
      body: by
        ? `Sua has updated its Child Safety policy. Please read it and sign it in the app by ${by}. After that, new families can't find you until you do. Lessons already booked carry on.`
        : `Sua has updated its Child Safety policy. Please read it and sign it in the app. Lessons already booked carry on.`,
      sms: by
        ? `Sua: please read and sign the updated Child Safety policy in the app by ${by}.`
        : 'Sua: please read and sign the updated Child Safety policy in the app.',
    };
  },
  child_safety_resign_overdue: {
    title: 'New families can’t find you yet',
    body: 'You haven’t signed Sua’s updated Child Safety policy, so you are hidden from new families. Lessons already booked carry on. Sign it in the app to appear again.',
    sms: "Sua: new families can't find you until you sign the updated Child Safety policy in the app. Booked lessons carry on.",
  },
  // The reason lives on the profile and the app renders it; inventing one here
  // would be worse than routing them to where the real answer is.
  verification_rejected: {
    title: 'Verification not approved',
    body: 'Your Sua tutor application was not approved. Open the app to see why and when you can apply again.',
    sms: 'Sua: your tutor application was not approved. Open Sua to see why and when you can apply again.',
  },
  verification_more_info: {
    title: 'More information needed',
    body: 'Sua needs more information to finish verifying you. Open the app to see exactly what is missing.',
    sms: 'Sua: we need more information to finish verifying you. Open Sua to see what is missing.',
  },

  // --- trust ----------------------------------------------------------------
  review_received: (p) => {
    const rating = num(p, 'rating');
    return {
      title: 'New review',
      body: rating ? `You received a new ${rating}-star review.` : 'You received a new review.',
      sms: rating
        ? `Sua: you received a new ${rating}-star review. Open Sua to read it.`
        : 'Sua: you received a new review. Open Sua to read it.',
    };
  },
  // To the parent who wrote it. Neutral on purpose: the admin's reason is kept
  // in the audit log and never sent, and Terms §10 is where the rules live.
  review_removed: {
    title: 'Your review was taken down',
    body: "We've taken down a review you wrote because it didn't follow Sua's rules for reviews (Terms, section 10).",
    sms: 'Sua: we have taken down a review you wrote because it did not follow our rules for reviews.',
  },
  review_restored: {
    title: 'Your review is back up',
    body: 'A review you wrote that we had taken down is showing on the tutor\'s profile again.',
    sms: 'Sua: a review you wrote is showing on the tutor profile again.',
  },
  // To whoever reported a review. Says what Sua decided, never why.
  review_report_decided: (p) => {
    const removed = str(p, 'outcome') === 'removed';
    return removed
      ? {
          title: 'We took the review down',
          body: 'Thank you for reporting it. We looked at the review and have taken it down.',
          sms: 'Sua: thank you for reporting a review. We looked at it and have taken it down.',
        }
      : {
          title: 'We looked at the review you reported',
          body: 'Thank you for reporting it. We looked at the review and it follows our rules, so it stays up.',
          sms: 'Sua: thank you for reporting a review. We looked at it and it stays up.',
        };
  },
  dispute_opened: {
    title: 'Dispute opened',
    body: 'A dispute has been opened on one of your lessons. Settlement is paused while our team reviews it.',
    sms: 'Sua: a dispute has been opened on one of your lessons. Payment is paused while we review it.',
  },
  dispute_withdrawn: {
    title: 'Dispute withdrawn',
    body: 'A dispute on one of your lessons has been withdrawn.',
    sms: 'Sua: a dispute on one of your lessons has been withdrawn.',
  },
  // The four resolutions mean opposite things to the two parties and the payload
  // does not say which is reading, so this stays outcome-neutral on purpose.
  dispute_resolved: {
    title: 'Dispute resolved',
    body: 'The dispute on your lesson has been resolved. Open Sua to see the outcome.',
    sms: 'Sua: the dispute on your lesson has been resolved. Open Sua to see the outcome.',
  },
  message_received: {
    title: 'New message',
    body: 'You have a new message on Sua.',
    sms: 'Sua: you have a new message. Open Sua to read it.',
  },
  progress_summary_ready: {
    title: 'Progress summary',
    body: 'This month’s progress summary is ready to read.',
    sms: 'Sua: this month’s progress summary is ready. Open Sua to read it.',
  },

  // --- safeguarding ---------------------------------------------------------
  // DELIBERATELY NEUTRAL, all of them. An allegation is not a finding, a push
  // body is read off a lock screen — sometimes in the very household the concern
  // is about — and a family must never be told anything that identifies a
  // concern or prejudges a review. Do not add detail here.
  account_suspended: {
    title: 'Account suspended',
    body: 'Your Sua account has been suspended pending review.',
    sms: 'Sua: your account has been suspended pending review. Open Sua and tap Help to reach us.',
  },
  account_reinstated: {
    title: 'Account reinstated',
    body: 'Your Sua account has been reinstated.',
    sms: 'Sua: your account has been reinstated.',
  },
  account_safeguarding_action: {
    title: 'Account update',
    body: 'There has been a decision on your Sua account. Open the app and tap Help to reach us.',
    sms: 'Sua: there has been a decision on your account. Open Sua and tap Help to reach us.',
  },
  sessions_paused_safeguarding: {
    title: 'Lessons paused',
    body: 'Your upcoming Sua lessons are paused while we complete a review. You will not be charged for paused lessons and your money stays protected.',
    sms: 'Sua: your upcoming lessons are paused while we complete a review. You will not be charged and your money is safe.',
  },
  contract_ended_safeguarding: {
    title: 'Tutoring ended',
    body: 'Your Sua tutoring arrangement has ended. Any money held for lessons not delivered is being refunded.',
    sms: 'Sua: your tutoring arrangement has ended. Money held for lessons not delivered is being refunded.',
  },
  // To the person who RAISED a concern. Says nothing about the outcome or the
  // child: it confirms a human looked, which is the whole reason it exists.
  welfare_report_resolved: {
    title: 'Sua safeguarding',
    body: 'The report you sent us has been reviewed. Thank you for raising it.',
    sms: 'Sua: the report you sent us has been reviewed. Thank you for raising it.',
  },
  safeguarding_complaint_threshold: {
    title: 'Safeguarding alert',
    body: 'A tutor has reached the complaint threshold and needs review.',
    sms: 'Sua ops: a tutor has reached the complaint threshold. Review the safeguarding queue.',
  },
  safeguarding_welfare_escalation: {
    title: 'Welfare escalation',
    body: 'A welfare or safety report needs senior review today.',
    sms: 'Sua ops: a welfare or safety report needs senior review today.',
  },
  ops_welfare_report: {
    title: 'Welfare concern reported',
    body: 'A concern about a child has been reported. Review it today in the Sua admin console.',
    sms: 'Sua ops: a child-welfare concern has been reported. Review it today in the admin console.',
  },

  // A tutor's photo is waiting on a human before any family sees it. NOT
  // critical: a pending photo is shown to nobody, so a delay costs nothing,
  // and SMS-ing admins on every photo change would burn the gateway
  // minute-budget that interactive OTP logins share.
  ops_teacher_photo_pending: {
    title: 'Tutor photo to review',
    body: 'A tutor has sent a profile photo for review. Approve or decline it in the Sua admin console.',
    sms: 'Sua ops: a tutor profile photo is waiting for review in the admin console.',
  },
  ops_review_reported: {
    title: 'Review reported',
    body: 'Someone has reported a review on a tutor profile. Keep it or take it down in the Sua admin console (Reviews).',
    sms: 'Sua ops: a review has been reported. Keep it or take it down in the admin console (Reviews).',
  },
  photo_approved: {
    title: 'Your photo is live',
    body: 'Your profile photo has been approved. Families will now see it when they search for a tutor.',
    sms: 'Sua: your profile photo has been approved and families can now see it.',
  },
  // The reviewer's note is deliberately NOT carried here. It is free text an
  // admin typed, so it has no length bound and would break the one-segment
  // rule; it is shown in full in the app, which is where they fix it anyway.
  photo_rejected: {
    title: 'Your photo needs changing',
    body: 'We could not use the profile photo you sent. Open Sua to see why and send another.',
    sms: 'Sua: we could not use your profile photo. Open the app to see why and send another.',
  },

  // Overdue safeguarding work. Admin-only, so the STAGE and AGE are useful —
  // but never the category, the tutor or the child: this is read off a lock
  // screen, and the narrative is encrypted at rest precisely so it does not
  // leak into an SMS.
  ops_safeguarding_overdue: (p) => {
    const queue = str(p, 'kind') === 'welfare_report' ? 'A welfare report' : 'A safeguarding case';
    const age = num(p, 'ageHours');
    const waited = age === null ? 'is past its target' : `has been open ${age}h`;
    const stage = str(p, 'stage');
    const need =
      stage === 'acknowledge'
        ? 'and nobody has picked it up'
        : stage === 'decide'
          ? 'with no outcome recorded'
          : 'and is still unresolved';
    return {
      title: 'Safeguarding work is overdue',
      body: `${queue} ${waited} ${need}. Open the admin console now.`,
      sms: `Sua ops: ${queue.toLowerCase()} ${waited} ${need}. Open the admin console.`,
    };
  },

  // --- operator alerts ------------------------------------------------------
  // Admin-only, never reaches a family, so detail is GOOD here: someone woken by
  // one of these should know what is broken without opening a laptop.
  ops_stuck_session: {
    title: 'Stuck session',
    body: 'A lesson has been open well past its end time and cannot settle until someone resolves it.',
    sms: 'Sua ops: a lesson is stuck open past its end time. Resolve it on the admin Sessions screen.',
  },
  ops_settlement_stuck: (p) => {
    const reason = str(p, 'reason');
    return {
      title: 'A session cannot be paid out',
      body: reason
        ? `Settlement has given up on a session after repeated failures: ${reason}. The tutor is unpaid and the escrow behind it is still held.`
        : 'Settlement has given up on a session after repeated failures. The tutor is unpaid and the escrow behind it is still held.',
      sms: 'Sua ops: a session cannot be paid out after repeated failures. The tutor is unpaid — see /admin/metrics.',
    };
  },
  ops_refund_backlog: (p) => {
    const reason = str(p, 'reason');
    return {
      title: 'Refunds are waiting to be sent',
      body: reason
        ? `Money owed back to families has not gone out: ${reason}. Sending it is a manual mobile-money transfer, so nothing happens until someone does it.`
        : 'Money owed back to families has not gone out. Sending it is a manual mobile-money transfer, so nothing happens until someone does it.',
      sms: 'Sua ops: refunds owed to families have not been sent. Open the admin refunds queue.',
    };
  },
  ops_treasury_short: (p) => {
    const reason = str(p, 'reason');
    return {
      title: 'Sua cannot pay tutors right now',
      body: reason
        ? `The payment gateway balance is short: ${reason}. Tutors' withdrawals are held — not failed — until it is topped up.`
        : "The payment gateway balance is short of what tutors could withdraw. Their withdrawals are held until it is topped up.",
      sms: 'Sua ops: the gateway balance is short and tutor withdrawals are held. Top up and check /admin/treasury.',
    };
  },
  ops_payouts_failed: (p) => {
    const n = num(p, 'failedCount');
    return {
      title: 'Withdrawals need a human',
      body: n
        ? `${n} tutor withdrawal(s) could not be sent and are waiting in the manual queue. Each one is a tutor who asked for their money and has not received it.`
        : 'Tutor withdrawals could not be sent and are waiting in the manual queue.',
      sms: 'Sua ops: tutor withdrawals failed and need a manual retry. Open the admin payouts queue.',
    };
  },
  ops_payouts_paused: (p) => {
    const by = str(p, 'byName');
    const reason = str(p, 'reason');
    const hours = num(p, 'hours');
    const waiting = num(p, 'waiting');
    const who = by ? ` by ${by}` : '';
    const since = hours ? ` ${hours} hours ago` : '';
    const queue = waiting ? ` ${waiting} withdrawal(s) are waiting.` : '';
    return {
      title: hours ? 'Tutor payouts are still switched off' : 'Tutor payouts switched off',
      body: `Automatic payouts were switched off${who}${since}${reason ? `: ${reason}` : ''}. Withdrawals are queued until someone pays them by hand or switches payouts back on.${queue}`,
      sms: hours
        ? `Sua ops: tutor payouts have been off for ${hours} hours. Check the admin payouts page.`
        : 'Sua ops: automatic tutor payouts were switched off. Check the admin payouts page.',
    };
  },
  ops_payouts_resumed: (p) => {
    const by = str(p, 'byName');
    return {
      title: 'Tutor payouts switched back on',
      body: `Automatic payouts were switched back on${by ? ` by ${by}` : ''}. Queued withdrawals go out on the next hourly sweep.`,
      sms: 'Sua ops: automatic tutor payouts are back on.',
    };
  },
  // Sua's own Google Meet rooms (MEETING_ROOM_PROVIDER=google). The link itself
  // is never in a notification: a push or an SMS can be read off a lock screen,
  // and the room is open to anyone who has the link.
  lesson_room_ready: (p) => {
    const ward = str(p, 'wardName');
    if (str(p, 'audience') === 'teacher') {
      return {
        title: 'Your lesson room is ready',
        body: `Sua has set up a Google Meet room for your online lessons${ward ? ` with ${ward}` : ''}. It is on each online lesson in the app, so there is no link for you to add.`,
        sms: `Sua: the lesson room for your online lessons${ward ? ` with ${ward}` : ''} is ready in the app.`,
      };
    }
    const whose = ward ? `${ward}’s` : 'your';
    return {
      title: 'Your lesson room is ready',
      body: `Sua has set up a Google Meet room for ${whose} online lessons. It is on each online lesson in the app. Anyone with the link can join, so please do not share it.`,
      sms: `Sua: the lesson room for ${whose} online lessons is ready in the app.`,
    };
  },
  lesson_room_changed: (p) => {
    const ward = str(p, 'wardName');
    const teacher = str(p, 'audience') === 'teacher';
    const whose = teacher ? `your online lessons${ward ? ` with ${ward}` : ''}` : `${ward ? `${ward}’s` : 'your'} online lessons`;
    if (p.byTutor === true) {
      return teacher
        ? {
            title: 'Add a new meeting link',
            body: `Sua has cleared the meeting link for ${whose}. Please add a new Google Meet, Zoom or Teams link in the app before the next lesson.`,
            sms: `Sua: the meeting link for ${whose} was cleared. Add a new one in the app before the next lesson.`,
          }
        : {
            title: 'Your lesson link has changed',
            body: `Sua has cleared the meeting link for ${whose}. Your tutor will add a new one, and it will show on each online lesson in the app.`,
            sms: `Sua: the meeting link for ${whose} was cleared. Your tutor will add a new one in the app.`,
          };
    }
    return {
      title: 'Your lesson room has changed',
      body: `${teacher ? 'Your' : ward ? `${ward}’s` : 'Your'} online lessons${teacher && ward ? ` with ${ward}` : ''} now happen in a new Google Meet room. The old link no longer opens. Use the room shown on each lesson in the app.`,
      sms: `Sua: ${whose} have a new room. The old link no longer works. Open the app for the new one.`,
    };
  },
  ops_meeting_room_failed: (p) => {
    const action = str(p, 'action');
    if (action === 'lock') {
      return {
        title: 'A lesson room could not be closed',
        body: 'An arrangement has ended or its tutor is suspended, and Sua could not close its Google Meet room, so anyone with the link can still join it. Sua tries again every 15 minutes. Check the Google setup now.',
        sms: 'Sua ops: a lesson room that should be closed is still open. Check the Google setup now.',
      };
    }
    if (action === 'open') {
      return {
        title: 'A lesson room could not be reopened',
        body: 'An arrangement is live again, but Sua could not reopen its Google Meet room, so nobody can join its lessons. Sua tries again every 15 minutes.',
        sms: 'Sua ops: a lesson room could not be reopened. Nobody can join its lessons. Check the console.',
      };
    }
    return {
      title: 'An online arrangement has no lesson room',
      body: 'Google refused to create a Meet room for an online arrangement, twice. Nobody can join its lessons until it has one. Sua tries again every 15 minutes; check the Google setup and the arrangement’s Lesson room card in the console.',
      sms: 'Sua ops: an online arrangement has no lesson room - Google keeps refusing. Check the console.',
    };
  },
  ops_payment_unmatched: (p) => {
    const amount = money(p) ?? 'a payment';
    const ref = str(p, 'reference');
    const at = ref ? ` (reference ${ref})` : '';
    if (str(p, 'reason') === 'amount_mismatch') {
      const expected = money(p, 'expectedMinor') ?? 'a different amount';
      return {
        title: 'A payment came in at the wrong amount',
        body: `Paystack reported ${amount} for a payment Sua expected to be ${expected}${at}. It was not applied. Check it in the admin payments list and settle or refund it by hand.`,
        sms: 'Sua ops: a payment came in at the wrong amount and was not applied. Check the admin payments list.',
      };
    }
    return {
      title: 'A payment came in that Sua could not match',
      body: `Paystack reported ${amount}${at} that matches no payment in Sua. The money is in the gateway balance but nobody has been credited for it. Find who paid and settle or refund it by hand.`,
      sms: 'Sua ops: a payment came in that matches no booking. Find who paid in the Paystack dashboard.',
    };
  },
};

/**
 * An installed client can be newer than this server, or a row can survive a
 * template being renamed. Readable beats blank.
 */
const FALLBACK: RenderedNotification = {
  title: 'Sua',
  body: 'You have a new notification. Open Sua to see it.',
  sms: 'Sua: you have a new notification. Open the Sua app to see it.',
};

export function renderNotification(
  template: string,
  payload: NotificationPayload = {},
  now: Date = new Date(),
): RenderedNotification {
  const entry = TEMPLATES[template as NotificationTemplate];
  if (!entry) return FALLBACK;
  if (typeof entry !== 'function') return { ...entry, sms: toGsm7(entry.sms) };
  try {
    const out = entry(payload, now);
    return { ...out, sms: toGsm7(out.sms) };
  } catch {
    // A renderer must never be able to stop a notification going out: a bad
    // payload is a copy problem, not a delivery problem.
    return FALLBACK;
  }
}
