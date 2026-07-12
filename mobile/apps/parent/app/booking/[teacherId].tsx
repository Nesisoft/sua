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
  Label,
  Loading,
  Muted,
  Screen,
  colors,
  fonts,
  humanize,
  money,
  qk,
  styles,
  useApi,
  useFeeRules,
  useParentProfile,
  useTeacher,
  useToast,
  useWards,
} from '@sua/mobile-core';
import { applyBps, clampMinor, estimateLineMinor, slotWithinWindows, weeksForMonths, type DeliveryMode } from '@sua/shared';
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

export default function Booking() {
  const teacherId = String(useLocalSearchParams<{ teacherId: string }>().teacherId ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const teacher = useTeacher(teacherId);
  const wards = useWards();
  const feeRules = useFeeRules();
  const parentProfile = useParentProfile();

  const [wardId, setWardId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [mode, setMode] = useState<DeliveryMode>('in_person');
  const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5]); // Mon/Wed/Fri default
  const [startTime, setStartTime] = useState('16:00'); // 4pm default
  const [hours, setHours] = useState(2);
  const [months, setMonths] = useState(3);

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

  const subjects = useMemo(() => {
    const map = new Map<string, { subjectId: string; subjectName: string }>();
    (t?.subjects ?? []).forEach((s) => map.set(s.subjectId, { subjectId: s.subjectId, subjectName: s.subjectName }));
    return [...map.values()];
  }, [t]);

  const modes: DeliveryMode[] = t?.capability === 'both' ? ['in_person', 'virtual'] : t?.capability === 'virtual' ? ['virtual'] : ['in_person'];

  const rate = useMemo(() => {
    if (!t || !subjectId) return null;
    const forMode = t.subjects.find((s) => s.subjectId === subjectId && s.mode === mode);
    const any = t.subjects.filter((s) => s.subjectId === subjectId).map((s) => s.hourlyRateMinor);
    return forMode?.hourlyRateMinor ?? (any.length ? Math.min(...any) : null);
  }, [t, subjectId, mode]);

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
            subjectId: subjectId as string,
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
      toast.success('Opening secure checkout…');
      await Linking.openURL(pay.authorizationUrl).catch(() => toast.error('Could not open the payment page.'));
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
  const canPay = !!wardId && !!subjectId && rate != null && weekdays.length > 0 && !book.isPending;

  return (
    <Screen header={<GreenHeader title="Configure booking" subtitle={`with ${t.fullName ?? 'your tutor'}`} onBack={() => router.back()} compact />}>
      {noWards ? (
        <>
          <EmptyState icon="account-child-outline" text="Add a child first — you’ll pick who this booking is for." />
          <Button title="Add a child" primary icon="plus" onPress={() => router.push('/wards')} />
        </>
      ) : (
        <>
          <View style={{ gap: 8 }}>
            <Label>For which child?</Label>
            <View style={styles.row}>
              {wards.data?.map((w) => (
                <Chip key={w.id} label={w.fullName} active={wardId === w.id} onPress={() => setWardId(w.id)} />
              ))}
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <Label>Subject</Label>
            <View style={styles.row}>
              {subjects.map((s) => (
                <Chip key={s.subjectId} label={s.subjectName} active={subjectId === s.subjectId} onPress={() => setSubjectId(s.subjectId)} />
              ))}
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <Label>Mode</Label>
            <View style={styles.row}>
              {modes.map((m) => (
                <Chip key={m} label={humanize(m)} active={mode === m} onPress={() => setMode(m)} />
              ))}
            </View>
          </View>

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

          {/* summary */}
          <Card style={{ gap: 10 }}>
            <SummaryRow label="When" value={weekdays.length ? `${fmtDays(weekdays)} · ${fmtTime(startTime)}` : 'Pick at least one day'} />
            <SummaryRow label={`Per session (${hours} hr${hours > 1 ? 's' : ''}${rate != null ? ` × ${money(rate)}` : ''})`} value={rate != null ? money(perSession) : '—'} />
            <Divider />
            <SummaryRow label="First month — escrow" value={rate != null ? money(firstMonth) : '—'} />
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

          <Button
            title={dueNow > 0 ? `Pay booking fee · ${money(dueNow)}` : 'Confirm booking · fee covered by credit'}
            primary
            icon="lock"
            loading={book.isPending}
            disabled={!canPay}
            onPress={() => book.mutate()}
          />
        </>
      )}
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
