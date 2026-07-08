import { useMemo, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AlertNote,
  Button,
  Card,
  Chip,
  Divider,
  GreenHeader,
  IconTile,
  Label,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  colors,
  fonts,
  humanize,
  money,
  qk,
  styles,
  useAmendments,
  useApi,
  useAuth,
  useBooking,
  useSessions,
  useTeacher,
  useToast,
} from '@sua/mobile-core';
import { estimateLineMinor, weeksForMonths, type ContractAmendmentDto, type DeliveryMode } from '@sua/shared';
import { messageOf } from '../../../src/errors';

const ACTIVE = ['trial', 'active'];

function amendmentSummary(a: ContractAmendmentDto): string {
  const p = a.changePayload as Record<string, unknown>;
  if (a.amendmentType === 'mode_change') return `Switch to ${humanize(String(p.mode ?? ''))}`;
  if (a.amendmentType === 'rate_change') return `New rate ${money(Number(p.hourlyRateMinor ?? 0))}/hr`;
  if (a.amendmentType === 'schedule_change') return 'New weekly schedule';
  return humanize(a.amendmentType);
}

export default function BookingDetail() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const myId = useAuth((s) => s.session?.userId);

  const booking = useBooking(id);
  const contractId = booking.data?.contractId ?? undefined;
  const teacher = useTeacher(booking.data?.teacherId);
  const amendments = useAmendments(contractId ?? '');
  const sessions = useSessions();

  const [proposeOpen, setProposeOpen] = useState(false);
  const [lineIdx, setLineIdx] = useState(0);
  const [newMode, setNewMode] = useState<DeliveryMode>('virtual');
  const [busy, setBusy] = useState(false);

  // Resolve each booking line's contract_subject id from a generated session (amendments need it).
  const amendable = useMemo(() => {
    const cs = (sessions.data ?? []).filter((s) => s.contractId === contractId);
    return (booking.data?.lines ?? [])
      .map((line) => {
        const match = cs.find((s) => s.subjectId === line.subjectId);
        return match ? { ...line, contractSubjectId: match.contractSubjectId, currentMode: match.mode } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x != null);
  }, [booking.data, sessions.data, contractId]);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await fn();
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.booking(id) }),
        contractId ? qc.invalidateQueries({ queryKey: qk.amendments(contractId) }) : Promise.resolve(),
      ]);
      if (done) toast.success(done);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const fund = useMutation({
    mutationFn: () => api.fundEscrow(contractId as string),
    onSuccess: async (res) => {
      toast.success(`Funding ${money(res.amountMinor)} — opening checkout…`);
      await Linking.openURL(res.authorizationUrl).catch(() => toast.error('Could not open the payment page.'));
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
  const isActive = b.contractStatus != null && ACTIVE.includes(b.contractStatus);
  // Escrow is billed monthly; estimatedTotalMinor is the whole-term total.
  const monthEscrow = b.lines.reduce(
    (sum, l) => sum + estimateLineMinor(l.hourlyRateMinor, l.hoursPerSession, l.sessionsPerWeek, weeksForMonths(1)),
    0,
  );

  return (
    <Screen header={<GreenHeader title={teacher.data?.fullName ?? 'Your booking'} subtitle="Tutoring plan" onBack={() => router.back()} compact />}>
      {/* summary */}
      <Card>
        <View style={styles.rowBetween}>
          <View style={{ gap: 2 }}>
            <Muted>Plan total · {b.durationMonths} months</Muted>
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

      {/* lines */}
      <SectionTitle>What’s included</SectionTitle>
      <Card style={{ gap: 12 }}>
        {b.lines.map((line, i) => (
          <View key={`${line.wardId}-${line.subjectId}`}>
            {i > 0 && <Divider />}
            <View style={[styles.row, { paddingTop: i > 0 ? 12 : 0 }]}>
              <IconTile icon="book-open-variant" tone="brandSoft" />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={styles.h3}>{line.subjectName}</Text>
                <Muted>
                  {humanize(line.mode)} · {money(line.hourlyRateMinor)}/hr · {line.sessionsPerWeek}×/wk · {line.hoursPerSession} hr
                </Muted>
              </View>
            </View>
          </View>
        ))}
      </Card>

      {isActive && contractId ? (
        <>
          {/* escrow */}
          <SectionTitle>This month’s escrow</SectionTitle>
          <Card>
            <View style={styles.row}>
              <IconTile icon="shield-check" tone="brand" />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.h3}>Fund this month</Text>
                <Muted>≈ {money(monthEscrow, b.currency)} · released to your tutor per verified session.</Muted>
              </View>
            </View>
            <Button title="Fund with MoMo / card" primary icon="lock" loading={fund.isPending} onPress={() => fund.mutate()} />
          </Card>

          {/* amendments */}
          <SectionTitle>Changes</SectionTitle>
          {amendments.data && amendments.data.length > 0 ? (
            amendments.data.map((a) => (
              <AmendmentCard
                key={a.id}
                a={a}
                mine={a.requestedBy === myId}
                busy={busy}
                onRespond={(decision) => act(() => api.respondAmendment(a.id, decision), decision === 'approve' ? 'Change approved' : 'Change declined')}
                onWithdraw={() => act(() => api.withdrawAmendment(a.id), 'Request withdrawn')}
              />
            ))
          ) : (
            <Card><Muted>No changes requested. Propose one below, or respond here when your tutor suggests a change.</Muted></Card>
          )}
          {amendable.length > 0 ? (
            <Button title="Propose a change" tone="ghost" icon="swap-horizontal" onPress={() => setProposeOpen(true)} />
          ) : (
            <AlertNote tone="info" icon="information-outline">You can propose changes once sessions are scheduled.</AlertNote>
          )}
        </>
      ) : (
        <AlertNote tone="info" icon="information-outline">
          Escrow funding and changes unlock once your tutor is matched and the plan goes active.
        </AlertNote>
      )}

      {/* propose dialog */}
      <Portal>
        <Dialog visible={proposeOpen} onDismiss={() => setProposeOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Propose a change</Dialog.Title>
          <Dialog.Content style={{ gap: 14 }}>
            <View style={{ gap: 8 }}>
              <Label>Subject</Label>
              <View style={styles.row}>
                {amendable.map((l, i) => (
                  <Chip key={l.contractSubjectId} label={l.subjectName} active={lineIdx === i} onPress={() => setLineIdx(i)} />
                ))}
              </View>
            </View>
            <View style={{ gap: 8 }}>
              <Label>New mode</Label>
              <View style={styles.row}>
                {(['in_person', 'virtual'] as DeliveryMode[]).map((m) => (
                  <Chip key={m} label={humanize(m)} active={newMode === m} onPress={() => setNewMode(m)} />
                ))}
              </View>
            </View>
            <Muted>Your tutor must approve before it takes effect on future sessions.</Muted>
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setProposeOpen(false)} />
            <Button
              title="Send request"
              primary
              compact
              full={false}
              loading={busy}
              onPress={() => {
                const line = amendable[lineIdx];
                if (!line) return;
                void act(
                  () => api.proposeAmendment(contractId as string, { amendmentType: 'mode_change', changePayload: { contractSubjectId: line.contractSubjectId, mode: newMode } }),
                  'Change requested — awaiting your tutor',
                ).then(() => setProposeOpen(false));
              }}
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}

function AmendmentCard({
  a,
  mine,
  busy,
  onRespond,
  onWithdraw,
}: {
  a: ContractAmendmentDto;
  mine: boolean;
  busy: boolean;
  onRespond: (decision: 'approve' | 'reject') => void;
  onWithdraw: () => void;
}) {
  const pending = a.status === 'proposed';
  return (
    <Card>
      <View style={styles.row}>
        <IconTile icon="swap-horizontal" tone={pending ? 'accent' : 'brandSoft'} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3}>{amendmentSummary(a)}</Text>
          <Muted>{mine ? 'You requested' : 'Your tutor requested'} · {a.status}</Muted>
        </View>
        {!pending ? <StatusBadge status={a.status} /> : null}
      </View>
      {pending && (
        <View style={[styles.row, { justifyContent: 'flex-end', gap: 8 }]}>
          {mine ? (
            <Button title="Withdraw" tone="ghost" compact full={false} disabled={busy} onPress={onWithdraw} />
          ) : (
            <>
              <Button title="Decline" tone="danger" compact full={false} disabled={busy} onPress={() => onRespond('reject')} />
              <Button title="Approve" primary compact full={false} disabled={busy} onPress={() => onRespond('approve')} />
            </>
          )}
        </View>
      )}
    </Card>
  );
}
