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
  slotWithinWindows,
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
    setWeekdays((cur) => {
      const next = cur.filter((d) => availWeekdays.includes(d));
      return next.length === cur.length ? cur : next;
    });
  }, [availWeekdays]);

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

  const perSession = rate != null ? estimateLineMinor(rate, hours, 1, 1) : 0;
  const firstMonth = rate != null ? estimateLineMinor(rate, hours, days, weeksForMonths(1)) : 0;
  // Booking fee mirrors the backend: clamp(applyBps(full-term total, pct), min, max) using the active GHS rule.
  const bookingFee = useMemo(() => {
    const total = rate != null ? estimateLineMinor(rate, hours, days, weeksForMonths(months)) : 0;
    const today = new Date().toISOString().slice(0, 10);
    const rule = (feeRules.data ?? [])
      .filter((r) => r.currency === 'GHS' && (!r.effectiveTo || r.effectiveTo >= today))
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    if (!rule) return FALLBACK_FEE_MINOR;
    return clampMinor(applyBps(total, rule.bookingFeePctBps), rule.bookingFeeMinMinor, rule.bookingFeeMaxMinor);
  }, [rate, hours, days, months, feeRules.data]);

  // Whole-fee credit model (mirrors the backend): credit applies only when it
  // fully covers the fee; a smaller balance is kept for a booking it can cover.
  const credit = parentProfile.data?.bookingFeeCreditMinor ?? 0;
  const creditApplied = credit >= bookingFee ? bookingFee : 0;
  const dueNow = bookingFee - creditApplied;

  const wardName = ward?.fullName ?? 'your child';
  const subjectNames = subjectIds.map((id) => subjectNameById.get(id) ?? '…');
  const subjectsLabel = subjectNames.length ? subjectNames.join(', ') : '—';

  // Resume an unfinished booking with THIS tutor instead of stacking duplicates.
  const resumable = useMemo(
    () => (bookings.data ?? []).find((b) => b.teacherId === teacherId && RESUMABLE.includes(b.status)),
    [bookings.data, teacherId],
  );

  const book = useMutation({
    mutationFn: async () => {
      // Concrete weekly slots so sessions can be generated (one per chosen weekday
      // at the chosen time; durationMinutes mirrors hours/session).
      const schedule = [...weekdays]
        .sort((a, b) => a - b)
        .map((weekday) => ({ weekday, startTime, durationMinutes: hours * 60 }));
      const booking = await api.createBooking({
        teacherId,
        durationMonths: months,
        lines: [
          {
            wardId: wardId as string,
            subjectIds,
            mode,
            hoursPerSession: hours,
            sessionsPerWeek: days,
            schedule,
          },
        ],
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
          <Button
            title="I’ve paid — re-check"
            primary
            icon="refresh"
            loading={recheck.isPending}
            onPress={() => recheck.mutate(pending.paymentId)}
          />
          <Button title="Re-open payment page" tone="ghost" icon="open-in-new" onPress={() => Linking.openURL(pending.authorizationUrl).catch(() => toast.error('Could not open the payment page.'))} />
        </Card>
        <AlertNote tone="info" icon="information-outline">
          Left the payment page without finishing? Complete it above, then tap “re-check” — we’ll
          confirm it with the gateway. You can also finish later from the booking.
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
  const canPay = !!wardId && subjectIds.length > 0 && teachesLevel && weekdays.length > 0 && !book.isPending;

  const goBack = () => (step > 0 ? setStep(step - 1) : router.back());

  const headerSubtitle = needsChild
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
      {step === 0 && resumable && !startFresh && (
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
          <Muted>Each booking is for one child. You can book again for another.</Muted>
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
          <Card style={{ gap: 10 }}>
            <SummaryRow label="Child" value={wardName} />
            <SummaryRow label="Session covers" value={subjectsLabel} />
            <SummaryRow label="Mode" value={humanize(mode)} />
            <SummaryRow label="When" value={`${fmtDays(weekdays)} · ${fmtTime(startTime)}`} />
            <SummaryRow label="Sessions / week" value={`${days} · ${hours} hr each`} />
            <SummaryRow label="Term" value={`${months} months`} />
          </Card>

          <Card style={{ gap: 10 }}>
            <SummaryRow label={`Per session (${hours} hr${hours > 1 ? 's' : ''}${rate != null ? ` × ${money(rate)}` : ''})`} value={rate != null ? money(perSession) : '—'} />
            <SummaryRow label="First month — escrow" value={rate != null ? money(firstMonth) : '—'} />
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
