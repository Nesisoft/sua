import { Linking, Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AlertNote,
  AmendmentsPanel,
  amountDue,
  MeetingPointCard,
  ReportConcernButton,
  Button,
  Card,
  Divider,
  GreenHeader,
  IconTile,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  colors,
  fonts,
  humanize,
  money,
  monthName,
  formatDeadline,
  formatDueDate,
  qk,
  styles,
  useApi,
  useBooking,
  useContractEscrow,
  useConfirm,
  usePayments,
  useTeacher,
  useToast,
} from '@sua/mobile-core';
import { estimateLineMinor, weeksForMonths, type EscrowPaymentPart } from '@sua/shared';
import { messageOf } from '../../../src/errors';

const ACTIVE = ['trial', 'active'];
const ENDED = ['cancelled', 'completed'];
// A parent can cancel up to (not including) admin match confirmation.
const CANCELLABLE = ['draft', 'payment_pending', 'paid', 'matching'];

export default function BookingDetail() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();

  const booking = useBooking(id);
  const contractId = booking.data?.contractId ?? undefined;
  const esc = useContractEscrow(contractId);
  // What is still to pay this month (see `amountDue`).
  const stillToPay = esc.data ? Math.max(0, amountDue(esc.data)) : 0;
  const teacher = useTeacher(booking.data?.teacherId);
  const payments = usePayments();

  const fund = useMutation({
    // The month being paid: an earlier month's balance, or the month the
    // escrow position reports — near a month's end, the NEXT month.
    mutationFn: ({ period, part }: { period?: string; part?: EscrowPaymentPart } = {}) =>
      api.fundEscrow(contractId as string, { ...(period ? { period } : {}), ...(part ? { part } : {}) }),
    onSuccess: async (res) => {
      // Money carried forward from lessons that never happened can cover the
      // whole month, in which case there is nothing to pay and no checkout.
      if (res.settled || !res.authorizationUrl) {
        toast.success('Covered by your credit — nothing to pay.');
        await qc.invalidateQueries({ queryKey: qk.wallet });
        return;
      }
      toast.success(`Funding ${money(res.amountMinor)} — opening checkout…`);
      await Linking.openURL(res.authorizationUrl).catch(() => toast.error('Could not open the payment page.'));
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const refundCredit = useMutation({
    mutationFn: () => api.refundEscrowCredit(contractId as string),
    onSuccess: async (res) => {
      // Asking twice legitimately refunds nothing the second time, and money a
      // delivered lesson is still waiting on is not the family's to take back —
      // so zero is a normal answer, not a refund to announce.
      if (res.refundedMinor > 0) {
        toast.success(
          `${money(res.refundedMinor)} will be returned to your mobile money — this can take a few working days.`,
        );
      } else {
        toast.show('There is nothing spare to refund right now.');
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.wallet }),
        qc.invalidateQueries({ queryKey: qk.refunds }),
      ]);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  // Re-verify a charge left `pending` by a missed/late webhook (money really taken).
  const endPaused = useMutation({
    mutationFn: (cid: string) =>
      api.proposeAmendment(cid, { amendmentType: 'contract_cancellation', changePayload: {} }),
    onSuccess: async () => {
      // Deliberately not "your refund is on its way": how much comes back depends
      // on what was funded and what was already taught, and promising a refund
      // that turns out to be nothing is worse than saying what is certain.
      toast.success('Arrangement ended — any payment for lessons that did not happen comes back to you');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.booking(id) }),
        qc.invalidateQueries({ queryKey: qk.bookings }),
        qc.invalidateQueries({ queryKey: qk.sessions }),
        qc.invalidateQueries({ queryKey: qk.wallet }),
        qc.invalidateQueries({ queryKey: qk.refunds }),
      ]);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const recheck = useMutation({
    mutationFn: (paymentId: string) => api.reconcilePayment(paymentId),
    onSuccess: async (res) => {
      if (res.settled) toast.success('Payment confirmed — thank you!');
      else toast.show(`Payment is ${humanize(res.status)}`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.payments }),
        qc.invalidateQueries({ queryKey: qk.booking(id) }),
        qc.invalidateQueries({ queryKey: qk.bookings }),
        // A settled charge materialises sessions/escrow.
        qc.invalidateQueries({ queryKey: qk.sessions }),
      ]);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  // Re-initialise checkout for a payment_pending booking — mints a fresh Paystack
  // link (BookingService.pay accepts draft|payment_pending). Reconcile stays the
  // preferred "already paid" path; this is for a genuinely abandoned checkout.
  const resume = useMutation({
    mutationFn: () => api.payBooking(id),
    onSuccess: async (pay) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.payments }),
        qc.invalidateQueries({ queryKey: qk.booking(id) }),
        qc.invalidateQueries({ queryKey: qk.bookings }),
      ]);
      if (pay.settled) {
        toast.success('Booking placed — we’ll match your tutor shortly.');
        return;
      }
      toast.success('Opening secure checkout…');
      await Linking.openURL(pay.authorizationUrl).catch(() => toast.error('Could not open the payment page.'));
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  // Cancel before match — fee is non-refundable but credited to the next booking.
  const cancel = useMutation({
    mutationFn: () => api.cancelBooking(id),
    onSuccess: async (res) => {
      toast.success(
        res.creditedMinor > 0
          ? `Booking cancelled · ${money(res.creditedMinor)} credited to your next booking`
          : 'Booking cancelled',
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.bookings }),
        qc.invalidateQueries({ queryKey: qk.booking(id) }),
        qc.invalidateQueries({ queryKey: qk.parentProfile }),
        // Cancelling voids the pending contract's scheduled sessions.
        qc.invalidateQueries({ queryKey: qk.sessions }),
      ]);
      router.back();
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  if (booking.isLoading || !booking.data) {
    return (
      <Screen header={<GreenHeader title="Booking" onBack={() => router.back()} compact />}>
        <Loading />
      </Screen>
    );
  }
  const b = booking.data;
  // A confirmed contract runs at `pending` in the happy path (only safeguarding
  // sets trial/active), so treat a contract_created booking as live too — that's
  // when escrow funding + amendments/cancellation apply.
  const isActive =
    b.contractStatus != null &&
    (ACTIVE.includes(b.contractStatus) || (b.contractStatus === 'pending' && b.status === 'contract_created'));
  const canCancel = CANCELLABLE.includes(b.status);
  // Sua froze this arrangement (safeguarding). Lessons are already cancelled, so
  // none of the live-contract blocks apply — but the family's prepayment is still
  // held behind it, and this is the only screen that can offer them a way out.
  const isPaused = b.contractStatus === 'suspended';
  // Escrow is billed monthly; estimatedTotalMinor is the whole-term total.
  const monthEscrow = b.lines.reduce(
    (sum, l) => sum + estimateLineMinor(l.hourlyRateMinor, l.hoursPerSession, l.sessionsPerWeek, weeksForMonths(1)),
    0,
  );
  const mine = (payments.data ?? []).filter(
    (p) => p.bookingId === id || (contractId && p.contractId === contractId),
  );
  const feePaid = mine.some((p) => p.paymentType === 'booking_fee' && p.status === 'success');
  const pendingFee = mine.find(
    (p) => p.paymentType === 'booking_fee' && (p.status === 'pending' || p.status === 'initiated'),
  );
  const needsPayment = b.status === 'payment_pending';

  const onEndPaused = async () => {
    const ok = await confirm({
      title: 'End this arrangement?',
      message:
        'Any payment you have made for lessons that have not happened will be refunded to you. ' +
        'This cannot be undone — you would need to book again to work with this tutor.',
      confirmLabel: 'End and refund',
      cancelLabel: 'Keep waiting',
      danger: true,
    });
    if (!ok || !contractId) return;
    endPaused.mutate(contractId);
  };

  const onCancel = async () => {
    const ok = await confirm({
      title: 'Cancel this booking?',
      message: feePaid
        ? `Your ${money(b.bookingFeeMinor, b.currency)} booking fee isn’t refunded, but it’s credited to your next booking. This can’t be undone.`
        : 'This booking will be cancelled. This can’t be undone.',
      confirmLabel: 'Cancel booking',
      cancelLabel: 'Keep booking',
      danger: true,
    });
    if (ok) cancel.mutate();
  };

  return (
    <Screen header={<GreenHeader title={teacher.data?.fullName ?? 'Your booking'} subtitle="Tutoring plan" onBack={() => router.back()} compact />}>
      {/* summary */}
      <Card>
        <View style={styles.rowBetween}>
          <View style={{ gap: 2 }}>
            {/* Rolling monthly (decision 2026-11): a new booking is one month and
                carries on. Older bookings were for a term. */}
            <Muted>{b.durationMonths > 1 ? `Plan total · ${b.durationMonths} months` : 'About each month · month to month'}</Muted>
            <Text style={{ fontFamily: fonts.display, fontSize: 26, color: colors.brand, letterSpacing: -0.5 }}>
              {money(b.estimatedTotalMinor, b.currency)}
            </Text>
          </View>
          <StatusBadge status={b.contractStatus ?? b.status} />
        </View>
        <Divider />
        <View style={styles.rowBetween}>
          <Muted>≈ {money(monthEscrow, b.currency)}/month</Muted>
          <Muted>Booking fee {money(b.bookingFeeMinor, b.currency)}</Muted>
        </View>
      </Card>

      {/* Finish payment — a prominent, resumable checkout for an abandoned booking. */}
      {needsPayment && (
        <Card tone="accent" style={{ gap: 12 }}>
          <View style={styles.row}>
            <IconTile icon="lock" tone="accent" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.h3}>Finish your payment</Text>
              <Muted>Your {money(b.bookingFeeMinor, b.currency)} booking fee isn’t paid yet — complete it to be matched.</Muted>
            </View>
          </View>
          <Button
            title={pendingFee ? 'Get a new payment link' : 'Pay booking fee'}
            primary
            icon="lock"
            loading={resume.isPending}
            onPress={() => resume.mutate()}
          />
          {/*
            The gateway now returns here by itself once a payment goes through,
            so re-checking is the fallback for when that hand-off doesn't land —
            no redirect, a dropped connection, the app not installed on the
            device that paid. It is deliberately secondary, not the main action.
          */}
          {pendingFee && (
            <Button
              title="Already paid? Check again"
              tone="ghost"
              icon="refresh"
              loading={recheck.isPending && recheck.variables === pendingFee.id}
              onPress={() => recheck.mutate(pendingFee.id)}
            />
          )}
        </Card>
      )}

      {/* lines */}
      <SectionTitle>What’s included</SectionTitle>
      <Card style={{ gap: 12 }}>
        {b.lines.map((line, i) => (
          <View key={`${line.wardId}-${i}`}>
            {i > 0 && <Divider />}
            <View style={[styles.row, { paddingTop: i > 0 ? 12 : 0 }]}>
              <IconTile icon="book-open-variant" tone="brandSoft" />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={styles.h3}>
                  {line.subjectNames.length ? line.subjectNames.join(', ') : line.subjectName}
                  {line.levelCode ? ` · ${line.levelCode}` : ''}
                </Text>
                <Muted>
                  {humanize(line.mode)} · {money(line.hourlyRateMinor)}/hr per session · {line.sessionsPerWeek}×/wk · {line.hoursPerSession} hr
                </Muted>
              </View>
            </View>
          </View>
        ))}
      </Card>

      {/*
        A frozen arrangement. The wording stays neutral on purpose — a review is
        not a finding, and the family must not be told anything that identifies a
        concern or prejudges it (same rule as the `sessions_paused_safeguarding`
        notification). What they DO need is the one thing this screen used to
        withhold: a way out, and their money.
      */}
      {isPaused && contractId ? (
        <>
          <SectionTitle>Lessons are paused</SectionTitle>
          <Card style={{ gap: 12 }}>
            <View style={styles.row}>
              <IconTile icon="pause-circle-outline" tone="accent" />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.h3}>Sua has paused this arrangement</Text>
                <Muted>
                  Upcoming lessons are cancelled while we carry out a review. We will let you know
                  when there is an outcome.
                </Muted>
              </View>
            </View>
            <AlertNote tone="info" icon="information-outline">
              You do not have to wait for us. You can end this arrangement now and we will refund
              anything you have paid for lessons that have not happened.
            </AlertNote>
            <Button
              title="End this arrangement and refund me"
              tone="danger"
              icon="close-circle-outline"
              loading={endPaused.isPending}
              onPress={onEndPaused}
            />
          </Card>
        </>
      ) : null}

      {/*
        Where lessons happen, and the tutor's number. Only once the contract is
        live: before an admin matches it there is nobody to meet, and the API
        discloses nothing either way.
      */}
      {isActive && contractId ? (
        <>
          <SectionTitle>Meeting point</SectionTitle>
          <MeetingPointCard
            contractId={contractId}
            isParent
            onSetLocation={() => router.push(`/lesson-location/${contractId}`)}
          />
        </>
      ) : null}

      {/* payments — status + re-verify a stuck (webhook-missed) charge */}
      {(() => {
        if (mine.length === 0) return null;
        return (
          <>
            <SectionTitle>Payments</SectionTitle>
            {mine.map((p) => {
              const pending = p.status === 'pending' || p.status === 'initiated';
              return (
                <Card key={p.id} style={{ gap: 10 }}>
                  <View style={styles.row}>
                    <IconTile icon={p.paymentType === 'booking_fee' ? 'receipt-text-outline' : 'shield-check'} tone="brandSoft" />
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text style={styles.h3}>{p.paymentType === 'booking_fee' ? 'Booking fee' : 'Escrow funding'}</Text>
                      <Muted>
                        {money(p.amountMinor, p.currency)} ·{' '}
                        {new Date(p.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                      </Muted>
                    </View>
                    <StatusBadge status={p.status} />
                  </View>
                  {pending && (
                    <>
                      <AlertNote tone="info" icon="information-outline">
                        We normally confirm this the moment you finish paying. Still showing
                        pending? Check again and we’ll ask the payment provider directly.
                      </AlertNote>
                      <Button
                        title="Already paid? Check again"
                        tone="ghost"
                        icon="refresh"
                        loading={recheck.isPending && recheck.variables === p.id}
                        onPress={() => recheck.mutate(p.id)}
                      />
                    </>
                  )}
                </Card>
              );
            })}
          </>
        );
      })()}

      {isActive && contractId ? (
        <>
          {/* escrow */}
          <SectionTitle>
            {esc.data && esc.data.period !== new Date().toISOString().slice(0, 7)
              ? `Paying for ${monthName(esc.data.period) ?? 'next month'}`
              : 'This month’s escrow'}
          </SectionTitle>
          <Card>
            <View style={styles.row}>
              <IconTile icon={esc.data?.funded ? 'shield-check' : 'shield-alert'} tone={esc.data?.funded ? 'brand' : 'accent'} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.h3}>{esc.data?.funded ? 'This month is paid' : 'Pay for this month'}</Text>
                <Muted>
                  {esc.data
                    ? esc.data.funded
                      ? `${money(esc.data.dueMinor, esc.data.currency)} for ${esc.data.period} · paid`
                      : // What is still to pay — not the whole bill, which misread a month
                        // paid partly (or with credit) as wholly unpaid.
                        (stillToPay < esc.data.dueMinor
                          ? `${money(stillToPay, esc.data.currency)} still to pay of ${money(esc.data.dueMinor, esc.data.currency)} for ${esc.data.period}`
                          : `${money(esc.data.dueMinor, esc.data.currency)} for ${esc.data.period}`) +
                        (esc.data.dueOn ? ` · due ${esc.data.dueOn}` : '')
                    : `≈ ${money(monthEscrow, b.currency)}`}{' '}
                  · a lesson goes ahead once it’s paid for, and your tutor is paid after it.
                </Muted>
              </View>
            </View>

            {esc.data && esc.data.creditMinor > 0 ? (
              <>
                <AlertNote tone="info" icon="cash-refund">
                  {money(esc.data.creditMinor, esc.data.currency)} credit from lessons that didn’t
                  happen will be applied to this month.
                  {esc.data.unfundedSessions > 0
                    ? ' Lessons you’ve already had but not paid for are covered out of it first.'
                    : ''}
                </AlertNote>
                <Button
                  title="Refund my credit instead"
                  tone="ghost"
                  compact
                  icon="cash-refund"
                  loading={refundCredit.isPending}
                  onPress={() => refundCredit.mutate()}
                />
              </>
            ) : null}

            {/* Every lesson is paid for before it happens (decision 2026-11). */}
            {esc.data && esc.data.paused ? (
              <AlertNote tone="danger" icon="calendar-remove">
                Lessons are off because they haven’t been paid for. Pay and the next one goes ahead.
                {esc.data.endsOn && formatDueDate(esc.data.endsOn)
                  ? ` If nothing is paid by ${formatDueDate(esc.data.endsOn)}, the arrangement ends and any money left is refunded.`
                  : ''}
              </AlertNote>
            ) : esc.data && esc.data.nextLessonPaid === false ? (
              <AlertNote tone="warn" icon="clock-alert-outline">
                {/* Past the cut-off but not yet swept (it runs every few minutes):
                    never name a deadline that has already gone. */}
                {esc.data.callOffAt && new Date(esc.data.callOffAt).getTime() <= Date.now()
                  ? 'Your next lesson isn’t paid for, so it’s about to be called off. Pay now for the one after to go ahead.'
                  : `Your next lesson isn’t paid for yet. Pay ${
                      formatDeadline(esc.data.callOffAt) ? `before ${formatDeadline(esc.data.callOffAt)}` : 'before it'
                    } or it’s called off.`}
              </AlertNote>
            ) : null}
            {esc.data && esc.data.unfundedSessions > 0 ? (
              <AlertNote tone="warn" icon="cash-clock">
                {esc.data.unfundedSessions} lesson{esc.data.unfundedSessions === 1 ? ' was' : 's were'} taught before
                {esc.data.unfundedSessions === 1 ? ' it was' : ' they were'} paid for.
              </AlertNote>
            ) : null}

            {!esc.data?.funded && (stillToPay > 0 || !esc.data) ? (
              <View style={{ gap: 8 }}>
                <Button
                  title={
                    esc.data?.paidInPart
                      ? `Pay the rest (${money(stillToPay, esc.data.currency)})`
                      : 'Pay with MoMo / card'
                  }
                  primary
                  icon="lock"
                  loading={fund.isPending && fund.variables?.part !== 'half'}
                  disabled={fund.isPending}
                  onPress={() => fund.mutate({ period: esc.data?.period })}
                />
                {/* A month can be paid in two halves: half now, the rest a few days
                    before the first lesson the half doesn't reach (decision 2026-11). */}
                {esc.data?.halfMinor && esc.data.halfMinor < stillToPay ? (
                  <>
                    <Button
                      title={`Pay half now (${money(esc.data.halfMinor, esc.data.currency)})`}
                      icon="circle-half-full"
                      loading={fund.isPending && fund.variables?.part === 'half'}
                      disabled={fund.isPending}
                      onPress={() => fund.mutate({ period: esc.data?.period, part: 'half' })}
                    />
                    <Muted style={{ fontSize: 12 }}>
                      The rest is due 3 days before the first lesson the half doesn't cover.
                    </Muted>
                  </>
                ) : null}
                {esc.data?.paidInPart && formatDueDate(esc.data.firstUncoveredAt) ? (
                  <Muted style={{ fontSize: 12 }}>
                    Part of this month is paid. Pay the rest by {formatDueDate(esc.data.dueOn)} so the lessons from{' '}
                    {formatDueDate(esc.data.firstUncoveredAt)} go ahead.
                  </Muted>
                ) : null}
              </View>
            ) : esc.data?.paused ? (
              // Credit covers the month but has not been applied to it yet.
              <Button title="Apply my credit" primary icon="cash-refund" loading={fund.isPending} onPress={() => fund.mutate({ period: esc.data?.period })} />
            ) : null}
          </Card>

          {/* An earlier month still owing for lessons already taught (decision
              2026-11, 1C). Paid separately, so the money lands in that month. */}
          {(esc.data?.earlierBalances ?? []).map((balance) => (
            <Card key={balance.period} style={{ gap: 10 }}>
              <View style={styles.row}>
                <IconTile icon="cash-clock" tone="accent" />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.h3}>
                    {money(balance.amountMinor, esc.data?.currency)} still owed for {monthName(balance.period) ?? balance.period}
                  </Text>
                  <Muted>
                    Some lessons that month were taught but aren’t fully paid for. Your tutor is paid for
                    them once you settle this.
                  </Muted>
                </View>
              </View>
              <Button
                title={`Pay ${monthName(balance.period) ?? 'that month'}’s balance`}
                primary
                icon="lock"
                loading={fund.isPending}
                onPress={() => fund.mutate({ period: balance.period })}
              />
            </Card>
          ))}

          {/* amendments (shared panel) */}
          <AmendmentsPanel contractId={contractId} />
        </>
      ) : isPaused || ENDED.includes(b.contractStatus ?? '') ? null : (
        // Only true BEFORE a match. On a paused or ended arrangement it read as
        // "this will unlock later", which is the opposite of what happened.
        <AlertNote tone="info" icon="information-outline">
          Escrow funding and changes unlock once your tutor is matched and the plan goes active.
        </AlertNote>
      )}

      {/* A concern about the tutor. Until now this control existed ONLY on a
          session screen, so a parent with no session row yet — or who simply
          looked where the arrangement lives — found nothing. Naming the tutor is
          what lets a welfare or safety report suspend them. */}
      {b.teacherId && (
        <>
          <SectionTitle>Something wrong?</SectionTitle>
          <Card style={{ gap: 10 }}>
            <Muted>
              Tell us about {b.teacherName ?? 'your tutor'}. Welfare and safety concerns are acted on the
              same day.
            </Muted>
            <ReportConcernButton teacherId={b.teacherId} label="Report a concern about your tutor" />
          </Card>
        </>
      )}

      {canCancel && (
        <>
          <SectionTitle>Cancel booking</SectionTitle>
          <Card style={{ gap: 10 }}>
            <Muted>
              {feePaid
                ? `You can cancel before your tutor is matched. Your ${money(b.bookingFeeMinor, b.currency)} booking fee isn’t refunded — it’s kept as credit toward your next booking.`
                : 'You can cancel this booking before your tutor is matched.'}
            </Muted>
            <Button
              title="Cancel booking"
              tone="danger"
              icon="close-circle-outline"
              loading={cancel.isPending}
              onPress={onCancel}
            />
          </Card>
        </>
      )}
    </Screen>
  );
}
