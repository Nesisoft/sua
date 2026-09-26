import { useEffect, useMemo, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  Button,
  Card,
  Chip,
  Divider,
  EmptyState,
  GreenHeader,
  IconTile,
  Badge,
  ChildPill,
  Label,
  Loading,
  Muted,
  ProgressSteps,
  Screen,
  SectionTitle,
  colors,
  fonts,
  humanize,
  money,
  qk,
  styles,
  useApi,
  useBookings,
  useFeeRules,
  useParentProfile,
  useSubjects,
  useTeacher,
  useToast,
  useWards,
} from '@sua/mobile-core';
import {
  applyBps,
  clampMinor,
  estimateLineMinor,
  MAX_SESSION_SUBJECTS,
  slotsOverlap,
  slotWithinWindows,
  wardDiscountBps,
  weeksForMonths,
  type DeliveryMode,
} from '@sua/shared';
import { messageOf } from '../../src/errors';

/** Fallback if fee-rules haven't loaded (fee_rules default: pct 0 ⇒ the GHS 80 minimum). */
const FALLBACK_FEE_MINOR = 8000;

/** weekday index 0=Sun … 6=Sat (matches sessions + the schedule slot's `weekday`). */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Bookable start times (on the hour, 7am–7pm), stored as 'HH:MM'. */
const TIME_SLOTS = Array.from({ length: 13 }, (_, i) => `${String(7 + i).padStart(2, '0')}:00`);
function fmtTime(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2));
  return `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;
}
function fmtDays(days: number[]): string {
  return days.length ? [...days].sort((a, b) => a - b).map((d) => WEEKDAYS[d]).join(', ') : '—';
}

/** A booking the parent can still finish paying for. */
const RESUMABLE = ['draft', 'payment_pending'];

const STEP_LABEL: Record<string, string> = { child: 'Child', schedule: 'Schedule', review: 'Review' };

/** One child's place in the booking: their session, their timetable, their rate. */
interface DraftLine {
  wardId: string;
  wardName: string;
  levelId: number | null;
  subjectIds: string[];
  subjectsLabel: string;
  mode: DeliveryMode;
  weekdays: number[];
  startTime: string;
  hours: number;
  rateMinor: number | null;
}

/** The weekly slots one line occupies — what a clash is checked against. */
const slotsOf = (l: DraftLine) =>
  l.weekdays.map((weekday) => ({ weekday, startTime: l.startTime, durationMinutes: l.hours * 60 }));

export default function Booking() {
  const sp = useLocalSearchParams<{ teacherId: string; wardId?: string; subjectIds?: string; mode?: string }>();
  const teacherId = String(sp.teacherId ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const teacher = useTeacher(teacherId);
  const wards = useWards();
  const feeRules = useFeeRules();
  const parentProfile = useParentProfile();
  const bookings = useBookings();

  // The parent already chose child + mode on Find (discovery), and up to 3 subjects.
  // Carry those forward — the wizard is just Schedule → Review. Only when the child
  // wasn't carried (direct entry) do we prepend a Child step.
  const chosenSubjectIds = useMemo(() => (sp.subjectIds ?? '').split(',').filter(Boolean), [sp.subjectIds]);
  const modeFromParam: DeliveryMode | null = sp.mode === 'in_person' || sp.mode === 'virtual' ? sp.mode : null;
  const needsChild = !sp.wardId;
  const STEP_KEYS = useMemo(() => (needsChild ? (['child', 'schedule', 'review'] as const) : (['schedule', 'review'] as const)), [needsChild]);
  const REVIEW = STEP_KEYS.length - 1;

  const [step, setStep] = useState(0);
  const [wardId, setWardId] = useState<string | null>(sp.wardId ?? null);
  // Per-session model: the session covers 1–3 subjects (content) at the child's
  // level. Seeded from the parent's Find choices; editable within that level.
  const [subjectIds, setSubjectIds] = useState<string[]>(chosenSubjectIds);
  const [mode, setMode] = useState<DeliveryMode>(modeFromParam ?? 'in_person');
  // Open the subject editor by default when nothing was carried from Find.
  const [showSubjectPicker, setShowSubjectPicker] = useState(chosenSubjectIds.length === 0);
  const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5]); // Mon/Wed/Fri default
  const [startTime, setStartTime] = useState('16:00'); // 4pm default
  const [hours, setHours] = useState(2);
  const [months, setMonths] = useState(3);
  // Siblings already added to this booking. The fields above are the line being
  // edited; these are the ones already settled. The server takes one line per
  // ward and applies the sibling discount by the order they arrive in, so the
  // order here IS the discount order — first child full price, then 10%, then 15%.
  const [siblings, setSiblings] = useState<DraftLine[]>([]);
  // After Paystack opens, the created booking is `payment_pending`; hold enough to
  // resume it (re-check the charge, or re-open the same checkout URL).
  const [pending, setPending] = useState<{ bookingId: string; paymentId: string; authorizationUrl: string } | null>(null);
  // Dismiss the "unfinished booking with this tutor" banner to start fresh.
  const [startFresh, setStartFresh] = useState(false);

  const days = weekdays.length; // sessions per week = number of chosen weekdays
  const toggleWeekday = (d: number) =>
    setWeekdays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));

  const t = teacher.data;

  // Constrain the picker to the teacher's availability windows for the chosen length.
  const availWindows = useMemo(() => t?.availabilityWindows ?? [], [t]);
  const durationMin = hours * 60;
  const availTimes = useMemo(
    () => TIME_SLOTS.filter((time) => [0, 1, 2, 3, 4, 5, 6].some((d) => slotWithinWindows(d, time, durationMin, availWindows))),
    [availWindows, durationMin],
  );
  const availWeekdays = useMemo(
    () => [0, 1, 2, 3, 4, 5, 6].filter((d) => slotWithinWindows(d, startTime, durationMin, availWindows)),
    [availWindows, startTime, durationMin],
  );
  // Keep the chosen time valid, and drop selected days no longer available.
  useEffect(() => {
    if (availTimes.length && !availTimes.includes(startTime)) setStartTime(availTimes[0]);
  }, [availTimes, startTime]);
  useEffect(() => {
    // Not before the tutor's windows have loaded. With none, `slotWithinWindows`
    // rejects every day, so this used to wipe the default Mon/Wed/Fri on the
    // first render — and because it only ever removes, they never came back. The
    // parent landed on Schedule with nothing selected and a dead Next button.
    if (availWindows.length === 0) return;
    setWeekdays((cur) => {
      const next = cur.filter((d) => availWeekdays.includes(d));
      return next.length === cur.length ? cur : next;
    });
  }, [availWeekdays, availWindows]);

  // The child's level drives both the pricing (the tutor's per-level rate) and the
  // subjects a session may cover (the level's catalog subjects).
  const subjectsCatalog = useSubjects();
  const ward = useMemo(() => wards.data?.find((w) => w.id === wardId) ?? null, [wards.data, wardId]);
  const wardLevelId = ward?.levelId ?? null;
  const levelSubjects = useMemo(
    () => (wardLevelId == null ? [] : (subjectsCatalog.data ?? []).filter((s) => s.levelId === wardLevelId)),
    [subjectsCatalog.data, wardLevelId],
  );
  const subjectNameById = useMemo(
    () => new Map((subjectsCatalog.data ?? []).map((s) => [s.id, s.name])),
    [subjectsCatalog.data],
  );

  // Drop any chosen subject that isn't for the current child's level (e.g. after
  // the parent changes the child on the fallback path).
  useEffect(() => {
    if (wardLevelId == null || levelSubjects.length === 0) return;
    setSubjectIds((cur) => {
      const valid = cur.filter((id) => levelSubjects.some((s) => s.id === id));
      return valid.length === cur.length ? cur : valid;
    });
  }, [wardLevelId, levelSubjects]);

  const toggleSubject = (id: string) =>
    setSubjectIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= MAX_SESSION_SUBJECTS ? cur : [...cur, id],
    );

  // Reconcile the mode against what this tutor actually offers.
  useEffect(() => {
    if (!t) return;
    if (t.capability === 'virtual') setMode('virtual');
    else if (t.capability === 'in_person') setMode('in_person');
    else if (modeFromParam) setMode(modeFromParam);
  }, [t, modeFromParam]);

  // Only ask for mode when the tutor supports both and Find didn't specify one.
  const modeSelectable = t?.capability === 'both' && !modeFromParam;

  // Per-session rate = the tutor's per-level rate for the child's level.
  const rate = useMemo(
    () => (t && wardLevelId != null ? t.levels.find((l) => l.levelId === wardLevelId)?.hourlyRateMinor ?? null : null),
    [t, wardLevelId],
  );
  const teachesLevel = rate != null;

  // Booking fee mirrors the backend: clamp(applyBps(full-term total, pct), min, max) using the active GHS rule.
  // The rule in force today — the booking fee AND the sibling discount are both
  // read off it, so they cannot disagree about which schedule applies.
  const activeRule = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return (feeRules.data ?? [])
      .filter((r) => r.currency === 'GHS' && (!r.effectiveTo || r.effectiveTo >= today))
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
  }, [feeRules.data]);

  const bookingFee = useMemo(() => {
    const total = rate != null ? estimateLineMinor(rate, hours, days, weeksForMonths(months)) : 0;
    if (!activeRule) return FALLBACK_FEE_MINOR;
    return clampMinor(
      applyBps(total, activeRule.bookingFeePctBps),
      activeRule.bookingFeeMinMinor,
      activeRule.bookingFeeMaxMinor,
    );
  }, [rate, hours, days, months, activeRule]);

  // Whole-fee credit model (mirrors the backend): credit applies only when it
  // fully covers the fee; a smaller balance is kept for a booking it can cover.
  const credit = parentProfile.data?.bookingFeeCreditMinor ?? 0;
  const creditApplied = credit >= bookingFee ? bookingFee : 0;
  const dueNow = bookingFee - creditApplied;

  const wardName = ward?.fullName ?? 'your child';
  const subjectNames = subjectIds.map((id) => subjectNameById.get(id) ?? '…');
  const subjectsLabel = subjectNames.length ? subjectNames.join(', ') : '—';

  /** The line currently being edited, in the same shape as the settled ones. */
  const draft = useMemo<DraftLine | null>(
    () =>
      wardId
        ? {
            wardId,
            wardName,
            levelId: wardLevelId,
            subjectIds,
            subjectsLabel,
            mode,
            weekdays,
            startTime,
            hours,
            rateMinor: rate,
          }
        : null,
    [wardId, wardName, wardLevelId, subjectIds, subjectsLabel, mode, weekdays, startTime, hours, rate],
  );

  /** Every child on this booking, in the order the discount is applied. */
  const allLines = useMemo(() => (draft ? [...siblings, draft] : siblings), [siblings, draft]);

  /**
   * Siblings this tutor could actually take.
   *
   * A child is only bookable with this tutor if the tutor PRICES their class
   * level — `createBooking` resolves the level from the ward and 400s if
   * `teacher_levels` has no rate for it. So the offer is filtered here rather
   * than letting the parent build a plan the server will refuse after they have
   * already reached the payment step.
   */
  const eligibleSiblings = useMemo(() => {
    const taken = new Set(allLines.map((l) => l.wardId));
    const prices = new Set((t?.levels ?? []).map((l) => l.levelId));
    return (wards.data ?? []).filter(
      (w) => !taken.has(w.id) && w.levelId != null && prices.has(w.levelId),
    );
  }, [wards.data, allLines, t]);

  /**
   * A clash between two children's timetables.
   *
   * The tutor cannot teach two lessons at once, and `assertSchedulable` rejects
   * the whole booking for it — after the parent has filled the wizard in. Caught
   * here so it is fixable where it was made.
   */
  const clash = useMemo(() => {
    // Identity is the ward ID, not the name: two children in one family can share
    // a name, and comparing names would silently skip exactly that clash.
    const slots = allLines.flatMap((l) =>
      slotsOf(l).map((sl) => ({ ...sl, wardId: l.wardId, who: l.wardName })),
    );
    for (let i = 0; i < slots.length; i += 1) {
      for (let j = i + 1; j < slots.length; j += 1) {
        const a = slots[i];
        const b = slots[j];
        if (
          a.wardId !== b.wardId &&
          slotsOverlap(a.weekday, a.startTime, a.durationMinutes, b.weekday, b.startTime, b.durationMinutes)
        ) {
          return `${a.who} and ${b.who} are booked at the same time — your tutor can only teach one at once.`;
        }
      }
    }
    return null;
  }, [allLines]);

  /** Per-child first-month escrow, and the sibling discount it earns. */
  const perChild = useMemo(
    () =>
      allLines.map((l, i) => {
        const gross = l.rateMinor != null ? estimateLineMinor(l.rateMinor, l.hours, l.weekdays.length, weeksForMonths(1)) : 0;
        const perSessionMinor = l.rateMinor != null ? estimateLineMinor(l.rateMinor, l.hours, 1, 1) : 0;
        // Mirrors the server: no discount for the first child, then by ward index.
        const bps = activeRule
          ? wardDiscountBps(i + 1, activeRule.ward2DiscountBps, activeRule.ward3plusDiscountBps)
          : 0;
        return { line: l, grossMinor: gross, perSessionMinor, discountBps: bps, discountMinor: applyBps(gross, bps) };
      }),
    [allLines, activeRule],
  );

  const monthTotal = perChild.reduce((n, p) => n + p.grossMinor, 0);
  const monthDiscount = perChild.reduce((n, p) => n + p.discountMinor, 0);

  /**
   * Settle the child being edited and start another.
   *
   * The wizard edits one child at a time; adding a sibling banks the current one
   * and resets the editable fields for the next, so the same Subject/Schedule
   * steps serve every child. Their timetable starts from the one just chosen —
   * families usually want siblings on the same days — and the clash check above
   * catches it if they leave the times identical.
   */
  function addSibling(nextWardId: string) {
    if (!draft) return;
    setSiblings((cur) => [...cur, draft]);
    setWardId(nextWardId);
    setSubjectIds([]);
    setShowSubjectPicker(true);
    // Straight to Schedule: the child is already known (they were picked from the
    // list), so the Child step has nothing left to ask.
    setStep(STEP_KEYS.indexOf('schedule'));
  }

  // Resume an unfinished booking with THIS tutor instead of stacking duplicates.
  const resumable = useMemo(
    () => (bookings.data ?? []).find((b) => b.teacherId === teacherId && RESUMABLE.includes(b.status)),
    [bookings.data, teacherId],
  );

  const book = useMutation({
    mutationFn: async () => {
      // Concrete weekly slots so sessions can be generated (one per chosen weekday
      // at the chosen time; durationMinutes mirrors hours/session).
      // One line per child. The server applies the sibling discount by the order
      // they arrive in, so this order is the discount order.
      const booking = await api.createBooking({
        teacherId,
        durationMonths: months,
        lines: allLines.map((l) => ({
          wardId: l.wardId,
          subjectIds: l.subjectIds,
          mode: l.mode,
          hoursPerSession: l.hours,
          sessionsPerWeek: l.weekdays.length,
          schedule: [...l.weekdays]
            .sort((a, b) => a - b)
            .map((weekday) => ({ weekday, startTime: l.startTime, durationMinutes: l.hours * 60 })),
        })),
      });
      const pay = await api.payBooking(booking.id);
      return { booking, pay };
    },
    onSuccess: async ({ booking, pay }) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.bookings }),
        qc.invalidateQueries({ queryKey: qk.parentProfile }),
      ]);
      if (pay.settled) {
        // Fee covered by credit — no checkout, straight to the booking.
        toast.success('Booking placed — we’ll match your tutor shortly.');
        router.replace(`/booking/detail/${booking.id}`);
        return;
      }
      // Enter the resumable "finish payment" view and open secure checkout.
      setPending({ bookingId: booking.id, paymentId: pay.paymentId, authorizationUrl: pay.authorizationUrl });
      toast.success('Opening secure checkout…');
      await Linking.openURL(pay.authorizationUrl).catch(() => toast.error('Could not open the payment page.'));
    },
    onError: (err) => {
      // The one thing the client can't pre-check is a clash with the tutor's OTHER
      // contracts (double-booking) — surface it and send them back to Schedule.
      toast.error(messageOf(err));
      setStep(STEP_KEYS.indexOf('schedule'));
    },
  });

  // Re-verify a charge left `pending` by a missed/late webhook (money really taken).
  const recheck = useMutation({
    mutationFn: (paymentId: string) => api.reconcilePayment(paymentId),
    onSuccess: async (res) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.payments }),
        qc.invalidateQueries({ queryKey: qk.bookings }),
        qc.invalidateQueries({ queryKey: qk.parentProfile }),
        qc.invalidateQueries({ queryKey: qk.sessions }),
      ]);
      if (res.settled) {
        toast.success('Payment confirmed — thank you!');
        if (pending) router.replace(`/booking/detail/${pending.bookingId}`);
      } else {
        toast.show(`Payment is ${humanize(res.status)} — finish it, then re-check.`);
      }
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  if (teacher.isLoading || !t) {
    return (
      <Screen header={<GreenHeader title="Book" onBack={() => router.back()} compact />}>
        <Loading />
      </Screen>
    );
  }

  const noWards = (wards.data?.length ?? 0) === 0;

  // --- Finish-payment view (after checkout opened; booking is payment_pending) ---
  if (pending) {
    return (
      <Screen header={<GreenHeader title="Finish payment" subtitle={`with ${t.fullName ?? 'your tutor'}`} onBack={() => router.replace(`/booking/detail/${pending.bookingId}`)} compact />}>
        <Card tone="brand" style={{ gap: 12 }}>
          <View style={styles.row}>
            <IconTile icon="lock" tone="brand" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.h3}>Complete your booking fee</Text>
              <Muted>{money(dueNow)} · pay securely with MoMo or card.</Muted>
            </View>
          </View>
          <Button title="Open the payment page" primary icon="open-in-new" onPress={() => Linking.openURL(pending.authorizationUrl).catch(() => toast.error('Could not open the payment page.'))} />
          {/*
            The gateway sends the browser back to the app once a payment goes
            through, so this is the fallback for when that hand-off doesn't land
            — no redirect, a dropped connection, paying on another device. It is
            deliberately secondary now; it used to be the only way back.
          */}
          <Button
            title="Already paid? Check again"
            tone="ghost"
            icon="refresh"
            loading={recheck.isPending}
            onPress={() => recheck.mutate(pending.paymentId)}
          />
        </Card>
        <AlertNote tone="info" icon="information-outline">
          Once you’ve paid we’ll bring you straight back here. If that doesn’t happen, tap “check
          again” and we’ll confirm it with the payment provider. You can also finish later from the
          booking.
        </AlertNote>
        <Button title="See booking details" tone="ghost" icon="chevron-right" onPress={() => router.replace(`/booking/detail/${pending.bookingId}`)} />
      </Screen>
    );
  }

  // --- No children yet: the whole wizard is gated on adding a child first ---
  if (noWards) {
    return (
      <Screen header={<GreenHeader title="Book a tutor" subtitle={`with ${t.fullName ?? 'your tutor'}`} onBack={() => router.back()} compact />}>
        <EmptyState icon="account-child-outline" text="Add a child first — you’ll pick who this booking is for." />
        <Button title="Add a child" primary icon="plus" onPress={() => router.push('/wards')} />
      </Screen>
    );
  }

  const stepKey = STEP_KEYS[step];
  const scheduleValid = weekdays.length > 0 && availTimes.includes(startTime);
  const stepValid =
    stepKey === 'child'
      ? !!wardId
      : stepKey === 'schedule'
        ? subjectIds.length > 0 && teachesLevel && scheduleValid
        : true;
  // Every child has to be complete, not just the one on screen — a sibling added
  // and left half-finished would otherwise be sent and rejected after payment
  // was already under way.
  const linesComplete =
    allLines.length > 0 &&
    allLines.every((l) => l.rateMinor != null && l.subjectIds.length > 0 && l.weekdays.length > 0);
  const canPay = linesComplete && !clash && !book.isPending;

  const goBack = () => (step > 0 ? setStep(step - 1) : router.back());

  // Once siblings are on the booking, naming one child in the header is wrong —
  // say how many it is for instead.
  const headerSubtitle =
    allLines.length > 1
      ? `${allLines.length} children · ${humanize(mode)}`
      : needsChild
        ? `Step ${step + 1} of ${STEP_KEYS.length} · ${STEP_LABEL[stepKey]}`
        : `${wardName} · ${humanize(mode)}`;

  return (
    <Screen
      header={
        <GreenHeader title={t.fullName ?? 'your tutor'} subtitle={headerSubtitle} onBack={goBack} compact>
          <View style={{ flex: 1, gap: 6 }}>
            <ProgressSteps total={STEP_KEYS.length} current={step + 1} onDark />
            <Text style={{ fontFamily: fonts.body, fontSize: 12, color: 'rgba(255,255,255,0.85)' }}>
              Step {step + 1} of {STEP_KEYS.length} · {STEP_LABEL[stepKey]}
            </Text>
          </View>
        </GreenHeader>
      }
    >
      {/* Resume an unfinished booking with this tutor rather than duplicating it. */}
      {/* Only on first entry: once a sibling has been added the parent is mid-plan,
          and offering to resume a different booking there is just confusing. */}
      {step === 0 && siblings.length === 0 && resumable && !startFresh && (
        <Card tone="accent" style={{ gap: 10 }}>
          <View style={styles.row}>
            <IconTile icon="progress-clock" tone="accent" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.h3}>Unfinished booking with this tutor</Text>
              <Muted>Pick up where you left off, or start a new plan.</Muted>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Button title="Resume" primary icon="arrow-right" onPress={() => router.replace(`/booking/detail/${resumable.id}`)} />
            </View>
            <Button title="Start new" tone="ghost" full={false} onPress={() => setStartFresh(true)} />
          </View>
        </Card>
      )}

      {/* Child step — only when the parent didn't come via the child-first Find flow */}
      {stepKey === 'child' && (
        <View style={{ gap: 8 }}>
          <Label>For which child?</Label>
          <View style={styles.row}>
            {wards.data?.map((w) => (
              <Chip key={w.id} label={w.fullName} active={wardId === w.id} onPress={() => setWardId(w.id)} />
            ))}
          </View>
          <Muted>Start with one child — you can add their brothers and sisters before you pay.</Muted>
        </View>
      )}

      {/* Schedule step — the session's subjects (content, from Find) sit at the
          top, editable within the child's level but never re-asked from scratch. */}
      {stepKey === 'schedule' && (
        <>
          {/* Carried context: child + session subjects + mode. */}
          <Card style={{ gap: 10 }}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Muted style={{ fontSize: 12 }}>This session covers</Muted>
                <Text style={styles.h3}>{subjectsLabel}</Text>
              </View>
              {levelSubjects.length > 0 && (
                <Button
                  title={showSubjectPicker ? 'Done' : 'Edit'}
                  tone="ghost"
                  compact
                  full={false}
                  onPress={() => setShowSubjectPicker((v) => !v)}
                />
              )}
            </View>

            {showSubjectPicker ? (
              <>
                <View style={styles.row}>
                  {levelSubjects.map((s) => {
                    const active = subjectIds.includes(s.id);
                    return (
                      <Chip
                        key={s.id}
                        label={s.name}
                        active={active}
                        disabled={!active && subjectIds.length >= MAX_SESSION_SUBJECTS}
                        onPress={() => toggleSubject(s.id)}
                      />
                    );
                  })}
                </View>
                <Muted style={{ fontSize: 12 }}>Up to {MAX_SESSION_SUBJECTS} subjects · one session, one fee.</Muted>
              </>
            ) : null}

            {modeSelectable && (
              <>
                <Divider />
                <View style={{ gap: 8 }}>
                  <Muted style={{ fontSize: 12 }}>Mode</Muted>
                  <View style={styles.row}>
                    {(['in_person', 'virtual'] as DeliveryMode[]).map((m) => (
                      <Chip key={m} label={humanize(m)} active={mode === m} onPress={() => setMode(m)} />
                    ))}
                  </View>
                </View>
              </>
            )}

            {teachesLevel ? (
              <Muted style={{ fontSize: 13 }}>
                {money(rate as number)}/hour · for {wardName} · {humanize(mode)}
              </Muted>
            ) : (
              <AlertNote tone="warn" icon="alert-circle-outline">
                This tutor doesn’t teach {wardName}’s class level. Pick another tutor for this child.
              </AlertNote>
            )}
          </Card>

          <SectionTitle>When should sessions run?</SectionTitle>

          <Stepper label="Hours / session" value={hours} min={1} max={4} onChange={setHours} />

          {availTimes.length === 0 ? (
            <AlertNote tone="info" icon="calendar-alert">
              This tutor has no availability that fits a {hours}-hour session. Try a shorter session or another tutor.
            </AlertNote>
          ) : (
            <>
              <View style={{ gap: 8 }}>
                <Label>Start time</Label>
                <View style={styles.row}>
                  {availTimes.map((tSlot) => (
                    <Chip key={tSlot} label={fmtTime(tSlot)} active={startTime === tSlot} onPress={() => setStartTime(tSlot)} />
                  ))}
                </View>
              </View>

              <View style={{ gap: 8 }}>
                <Label>Which days? (each is one session/week)</Label>
                <View style={styles.row}>
                  {availWeekdays.map((d) => (
                    <Chip key={d} label={WEEKDAYS[d]} active={weekdays.includes(d)} onPress={() => toggleWeekday(d)} />
                  ))}
                </View>
                <Muted>Only the tutor’s available days at {fmtTime(startTime)} are shown.</Muted>
              </View>
            </>
          )}

          <View style={{ gap: 8 }}>
            <Label>Duration (min. 3 months)</Label>
            <View style={styles.row}>
              {[3, 6, 12].map((m) => (
                <Chip key={m} label={`${m} months`} active={months === m} onPress={() => setMonths(m)} />
              ))}
            </View>
          </View>
        </>
      )}

      {/* Review step (first money action) */}
      {stepKey === 'review' && (
        <>
          <SectionTitle>Review your plan</SectionTitle>

          {perChild.map((p, i) => (
            <Card key={p.line.wardId} style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ChildPill name={p.line.wardName} />
                {p.discountBps > 0 && <Badge tone="accent" label={`${p.discountBps / 100}% sibling discount`} />}
                <View style={{ flex: 1 }} />
                {i < siblings.length && (
                  <Button
                    title="Remove"
                    tone="ghost"
                    compact
                    full={false}
                    icon="close"
                    onPress={() => setSiblings((cur) => cur.filter((l) => l.wardId !== p.line.wardId))}
                  />
                )}
              </View>
              <SummaryRow label="Session covers" value={p.line.subjectsLabel} />
              <SummaryRow label="Mode" value={humanize(p.line.mode)} />
              <SummaryRow label="When" value={`${fmtDays(p.line.weekdays)} · ${fmtTime(p.line.startTime)}`} />
              <SummaryRow label="Sessions / week" value={`${p.line.weekdays.length} · ${p.line.hours} hr each`} />
              <SummaryRow
                label={`Per session (${p.line.hours} hr${p.line.hours > 1 ? 's' : ''}${p.line.rateMinor != null ? ` × ${money(p.line.rateMinor)}` : ''})`}
                value={p.line.rateMinor != null ? money(p.perSessionMinor) : '—'}
              />
              <SummaryRow
                label="First month — escrow"
                value={p.line.rateMinor != null ? money(p.grossMinor) : '—'}
              />
            </Card>
          ))}

          {clash && (
            <AlertNote tone="danger" icon="alert-circle-outline">
              {clash}
            </AlertNote>
          )}

          {eligibleSiblings.length > 0 && (
            <Card style={{ gap: 10 }}>
              <Label>Another child with the same tutor?</Label>
              <Muted>
                Each child gets their own lessons and their own timetable.
                {activeRule
                  ? ` Your second child is ${activeRule.ward2DiscountBps / 100}% off, and any after that ${activeRule.ward3plusDiscountBps / 100}%.`
                  : ''}
              </Muted>
              <View style={styles.row}>
                {eligibleSiblings.map((w) => (
                  <Chip key={w.id} label={w.fullName} onPress={() => addSibling(w.id)} />
                ))}
              </View>
            </Card>
          )}

          <Card style={{ gap: 10 }}>
            <SummaryRow label="Term" value={`${months} months`} />
            <SummaryRow
              label={allLines.length > 1 ? `First month — ${allLines.length} children` : 'First month — escrow'}
              value={money(monthTotal)}
            />
            {monthDiscount > 0 && <SummaryRow label="Sibling discount" value={`− ${money(monthDiscount)}`} />}
            <Divider />
            <SummaryRow label="Booking fee" value={money(bookingFee)} />
            {creditApplied > 0 && <SummaryRow label="Booking credit applied" value={`− ${money(creditApplied)}`} />}
            <SummaryRow label="Due now" value={money(dueNow)} strong />
          </Card>

          {credit > 0 && creditApplied === 0 && (
            <AlertNote tone="info" icon="wallet-outline">
              You have {money(credit)} booking credit — it’ll apply to a booking whose fee it fully covers.
            </AlertNote>
          )}

          <AlertNote tone="info" icon="shield-check">
            You pay one month at a time — not the whole term. Escrow releases to the teacher per verified session.
          </AlertNote>
        </>
      )}

      {/* Footer nav */}
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', marginTop: 4 }}>
        {step > 0 && <Button title="Back" tone="ghost" icon="chevron-left" full={false} onPress={goBack} />}
        <View style={{ flex: 1 }}>
          {step < REVIEW ? (
            <Button title="Next" primary icon="arrow-right" disabled={!stepValid} onPress={() => setStep(step + 1)} />
          ) : (
            <Button
              title={dueNow > 0 ? `Confirm & pay · ${money(dueNow)}` : 'Confirm booking · fee covered by credit'}
              primary
              icon="lock"
              loading={book.isPending}
              disabled={!canPay}
              onPress={() => book.mutate()}
            />
          )}
        </View>
      </View>
    </Screen>
  );
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Label>{label}</Label>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
        <StepBtn icon="minus" disabled={value <= min} onPress={() => onChange(Math.max(min, value - 1))} />
        <Text style={{ fontFamily: fonts.displaySemi, fontSize: 22, color: colors.ink, minWidth: 28, textAlign: 'center' }}>{value}</Text>
        <StepBtn icon="plus" disabled={value >= max} onPress={() => onChange(Math.min(max, value + 1))} />
      </View>
    </View>
  );
}

function StepBtn({ icon, onPress, disabled }: { icon: 'plus' | 'minus'; onPress: () => void; disabled?: boolean }) {
  return (
    <View style={{ opacity: disabled ? 0.4 : 1 }}>
      <Button title="" icon={icon} tone="ghost" compact full={false} disabled={disabled} onPress={onPress} />
    </View>
  );
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.rowBetween}>
      <Muted style={strong ? { color: colors.ink, fontFamily: fonts.semibold } : undefined}>{label}</Muted>
      <Text style={{ fontFamily: strong ? fonts.bold : fonts.semibold, fontSize: strong ? 17 : 15, color: strong ? colors.brand : colors.ink }}>
        {value}
      </Text>
    </View>
  );
}
