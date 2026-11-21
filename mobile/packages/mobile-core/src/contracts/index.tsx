import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ContractAmendmentDto, DeliveryMode } from '@sua/shared';
import { useApi, useAuth } from '../provider';
import { useToast } from '../ui/toast';
import { qk } from '../query/keys';
import { useAmendments, useContractEscrow, useContractStop, useSessions, useSubjects } from '../query/hooks';
import { formatDueDate } from '../billing/prompt';
import { AlertNote, Button, Card, Chip, Field, IconTile, Label, Muted, SectionTitle, StatusBadge } from '../ui';
import { colors, fonts, styles } from '../theme';
import { money } from '../utils/format';

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

function humanize(v: string): string {
  return v.replace(/_/g, ' ');
}

function summary(a: ContractAmendmentDto): string {
  const p = a.changePayload as Record<string, unknown>;
  if (a.amendmentType === 'mode_change') return `Switch to ${humanize(String(p.mode ?? ''))}`;
  if (a.amendmentType === 'rate_change') return `New rate ${money(Number(p.hourlyRateMinor ?? 0))}/hr`;
  if (a.amendmentType === 'schedule_change') return 'New weekly schedule';
  if (a.amendmentType === 'contract_cancellation') return 'End this contract';
  return humanize(a.amendmentType);
}

/**
 * Contract amendments for either party: list + approve/reject the counter-party's
 * proposals, withdraw your own, and propose a mode change. `contractSubjectId` is
 * resolved from the contract's generated sessions (booking lines don't carry it),
 * with subject names from the catalog. Used by both the parent booking detail and
 * the teacher contract screen.
 */
export function AmendmentsPanel({ contractId }: { contractId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const myId = useAuth((s) => s.session?.userId);
  const myRole = useAuth((s) => s.session?.role);
  const stop = useContractStop(contractId);
  const [stopOpen, setStopOpen] = useState(false);
  const amendments = useAmendments(contractId);
  const escrow = useContractEscrow(contractId);
  const sessions = useSessions();
  // Sua froze this arrangement over a safeguarding review. Ending it is then a
  // different action entirely: the counter-party is the suspended tutor, who
  // cannot answer, so the server applies it immediately and free of any
  // cancellation fee. Describing it as a request that "the other party must
  // approve" and that "may carry a one-session fee" is not a wording nit — it
  // is the fee warning that stops a family reclaiming money Sua is holding.
  const frozen = escrow.data?.contractStatus === 'suspended';
  const subjects = useSubjects();

  const [open, setOpen] = useState(false);
  const [lineIdx, setLineIdx] = useState(0);
  const [newMode, setNewMode] = useState<DeliveryMode>('virtual');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const amendable = useMemo(() => {
    const names = new Map((subjects.data ?? []).map((s) => [s.id, s.name]));
    const seen = new Map<string, { contractSubjectId: string; subjectId: string; name: string }>();
    for (const s of sessions.data ?? []) {
      if (s.contractId !== contractId || seen.has(s.subjectId)) continue;
      seen.set(s.subjectId, { contractSubjectId: s.contractSubjectId, subjectId: s.subjectId, name: names.get(s.subjectId) ?? 'Subject' });
    }
    return [...seen.values()];
  }, [sessions.data, subjects.data, contractId]);

  async function run(fn: () => Promise<unknown>, done: string) {
    try {
      await fn();
      // Applying a mode/schedule/rate/cancellation change regenerates or flips
      // future sessions server-side, so refresh the sessions list too, not just
      // the amendments panel.
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.amendments(contractId) }),
        qc.invalidateQueries({ queryKey: qk.sessions }),
        // A cancellation settles escrow and can raise a refund the family is owed,
        // so the money screens are stale the moment this returns.
        qc.invalidateQueries({ queryKey: qk.wallet }),
        qc.invalidateQueries({ queryKey: qk.refunds }),
      ]);
      toast.success(done);
    } catch (err) {
      toast.error(messageOf(err));
    }
  }

  const respond = useMutation({
    mutationFn: (v: { id: string; decision: 'approve' | 'reject' }) => api.respondAmendment(v.id, v.decision),
    onSuccess: async (_d, v) => run(async () => {}, v.decision === 'approve' ? 'Change approved' : 'Change declined'),
    onError: (err) => toast.error(messageOf(err)),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.withdrawAmendment(id),
    onSuccess: () => run(async () => {}, 'Request withdrawn'),
    onError: (err) => toast.error(messageOf(err)),
  });
  const propose = useMutation({
    mutationFn: () => {
      const line = amendable[lineIdx];
      return api.proposeAmendment(contractId, { amendmentType: 'mode_change', changePayload: { contractSubjectId: line.contractSubjectId, mode: newMode } });
    },
    onSuccess: () => {
      setOpen(false);
      void run(async () => {}, 'Change requested');
    },
    onError: (err) => toast.error(messageOf(err)),
  });
  const proposeCancel = useMutation({
    mutationFn: () =>
      api.proposeAmendment(contractId, {
        amendmentType: 'contract_cancellation',
        changePayload: cancelReason.trim() ? { reason: cancelReason.trim() } : {},
      }),
    onSuccess: (a) => {
      setCancelOpen(false);
      setCancelReason('');
      // A frozen contract is ended outright rather than proposed, so the server
      // hands back an `applied` amendment — report what actually happened.
      void run(
        async () => {},
        a.status === 'applied' ? 'Arrangement ended' : 'Cancellation requested',
      );
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const stopMutation = useMutation({
    mutationFn: (undo: boolean) => (undo ? api.undoContractStop(contractId) : api.stopContract(contractId)),
    onSuccess: async (res, undo) => {
      setStopOpen(false);
      qc.setQueryData(qk.contractStop(contractId), res);
      await run(
        async () => {},
        undo ? 'The arrangement carries on' : `Stopping after ${formatDueDate(res.stopsOn) ?? 'this month'}`,
      );
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const list = amendments.data ?? [];
  const cancellationOpen = list.some((a) => a.amendmentType === 'contract_cancellation' && a.status === 'proposed');

  return (
    <>
      <SectionTitle>Changes</SectionTitle>
      {list.length > 0 ? (
        list.map((a) => (
          <AmendmentCard
            key={a.id}
            a={a}
            mine={a.requestedBy === myId}
            busy={respond.isPending || withdraw.isPending}
            onRespond={(decision) => respond.mutate({ id: a.id, decision })}
            onWithdraw={() => withdraw.mutate(a.id)}
          />
        ))
      ) : (
        <Card><Muted>No changes requested. Propose one below, or respond here when the other party suggests a change.</Muted></Card>
      )}

      {frozen ? (
        <AlertNote tone="warn" icon="pause-circle-outline">
          Sua has paused this arrangement while it reviews a concern. Changes can’t be requested until that’s
          settled.
        </AlertNote>
      ) : amendable.length > 0 ? (
        <Button title="Propose a change" tone="ghost" icon="swap-horizontal" onPress={() => setOpen(true)} />
      ) : (
        <AlertNote tone="info" icon="information-outline">Changes can be proposed once sessions are scheduled.</AlertNote>
      )}

      {!frozen ? (
        <StopAfterThisMonth
          stopsOn={stop.data?.stopsOn ?? null}
          requestedBy={stop.data?.requestedBy ?? null}
          canStop={!!stop.data?.canStop}
          canUndo={!!stop.data?.canUndo}
          mine={!!stop.data?.requestedBy && stop.data.requestedBy === myRole}
          busy={stopMutation.isPending}
          onStop={() => setStopOpen(true)}
          onUndo={() => stopMutation.mutate(true)}
        />
      ) : null}

      {!cancellationOpen && (
        <Button
          title={frozen ? 'End this arrangement' : 'Ask to end it now'}
          tone="danger"
          icon="close-circle-outline"
          onPress={() => setCancelOpen(true)}
        />
      )}

      <Portal>
        <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Propose a change</Dialog.Title>
          <Dialog.Content style={{ gap: 14 }}>
            <View style={{ gap: 8 }}>
              <Label>Subject</Label>
              <View style={styles.row}>
                {amendable.map((l, i) => (
                  <Chip key={l.contractSubjectId} label={l.name} active={lineIdx === i} onPress={() => setLineIdx(i)} />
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
            <Muted>The other party must approve before it takes effect on future sessions.</Muted>
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setOpen(false)} />
            <Button title="Send request" primary compact full={false} loading={propose.isPending} onPress={() => propose.mutate()} />
          </Dialog.Actions>
        </Dialog>
      </Portal>

      <Portal>
        <Dialog visible={cancelOpen} onDismiss={() => setCancelOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>
            {frozen ? 'End this arrangement?' : 'End this contract?'}
          </Dialog.Title>
          <Dialog.Content style={{ gap: 14 }}>
            <Muted>
              {frozen
                ? 'This ends it straight away — nobody else has to agree. Lessons that already went ahead are paid ' +
                  'to your tutor, and everything left for lessons that have not happened comes back to you in ' +
                  'full, with no cancellation fee. It cannot be undone.'
                : 'The other party must agree before it takes effect. Then future lessons stop, lessons already ' +
                  'taught are paid for, and every lesson that has not happened is refunded in full — there is ' +
                  'no cancellation fee. To finish at the end of the month without asking, use “Stop after this ' +
                  'month” instead.'}
            </Muted>
            <Field label="Reason (optional)" value={cancelReason} onChangeText={setCancelReason} placeholder="Tell them why" />
          </Dialog.Content>
          <Dialog.Actions>
            <Button title={frozen ? 'Keep waiting' : 'Keep going'} tone="ghost" compact full={false} onPress={() => setCancelOpen(false)} />
            <Button
              title={frozen ? 'End and refund' : 'Ask to end now'}
              tone="danger"
              compact
              full={false}
              loading={proposeCancel.isPending}
              onPress={() => proposeCancel.mutate()}
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>

      <Portal>
        <Dialog visible={stopOpen} onDismiss={() => setStopOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Stop after this month?</Dialog.Title>
          <Dialog.Content style={{ gap: 14 }}>
            <Muted>
              {myRole === 'parent'
                ? 'Lessons carry on until the end of this month. Then the arrangement ends, and any money not ' +
                  'used is refunded to you. Your tutor is told — nobody has to agree, and you can change your ' +
                  'mind until then.'
                : 'Lessons carry on until the end of this month. Then the arrangement ends, and you are paid for ' +
                  'every lesson you taught. The family is told — nobody has to agree, and you can change your ' +
                  'mind until then.'}
            </Muted>
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Keep going" tone="ghost" compact full={false} onPress={() => setStopOpen(false)} />
            <Button
              title="Stop after this month"
              tone="danger"
              compact
              full={false}
              loading={stopMutation.isPending}
              onPress={() => stopMutation.mutate(false)}
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </>
  );
}

/**
 * Arrangements roll month to month (decision 2026-11). Either side may stop at
 * the end of the month without asking; the one who chose it can change their
 * mind until then.
 */
function StopAfterThisMonth({
  stopsOn,
  requestedBy,
  canStop,
  canUndo,
  mine,
  busy,
  onStop,
  onUndo,
}: {
  stopsOn: string | null;
  requestedBy: 'parent' | 'teacher' | null;
  canStop: boolean;
  canUndo: boolean;
  mine: boolean;
  busy: boolean;
  onStop: () => void;
  onUndo: () => void;
}) {
  const day = formatDueDate(stopsOn);
  if (stopsOn && day) {
    const who = requestedBy ? (mine ? 'You chose to stop it.' : `The ${requestedBy === 'parent' ? 'family' : 'tutor'} chose to stop it.`) : '';
    return (
      <View style={{ gap: 8 }}>
        <AlertNote tone="warn" icon="calendar-end">
          {`This arrangement ends after ${day}. ${who} Lessons carry on until then, and any money not used is refunded.`.trim()}
        </AlertNote>
        {canUndo ? (
          <Button title="Keep going instead" tone="ghost" icon="restore" loading={busy} onPress={onUndo} />
        ) : null}
      </View>
    );
  }
  if (!canStop) return null;
  return <Button title="Stop after this month" tone="ghost" icon="calendar-end" onPress={onStop} />;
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
          <Text style={styles.h3}>{summary(a)}</Text>
          <Muted>{mine ? 'You requested' : 'The other party requested'} · {a.status}</Muted>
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
