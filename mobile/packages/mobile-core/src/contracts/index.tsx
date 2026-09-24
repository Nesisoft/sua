import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ContractAmendmentDto, DeliveryMode } from '@sua/shared';
import { useApi, useAuth } from '../provider';
import { useToast } from '../ui/toast';
import { qk } from '../query/keys';
import { useAmendments, useContractEscrow, useSessions, useSubjects } from '../query/hooks';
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

      {!cancellationOpen && (
        <Button
          title={frozen ? 'End this arrangement' : 'Request to end this contract'}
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
                : 'The other party must approve before it takes effect. Future sessions stop. Lessons already ' +
                  'taught are paid to your tutor first, and the rest of your escrow is refunded per Sua’s ' +
                  'cancellation policy — a late cancellation may carry a one-session fee.'}
            </Muted>
            <Field label="Reason (optional)" value={cancelReason} onChangeText={setCancelReason} placeholder="Tell them why" />
          </Dialog.Content>
          <Dialog.Actions>
            <Button title={frozen ? 'Keep waiting' : 'Keep contract'} tone="ghost" compact full={false} onPress={() => setCancelOpen(false)} />
            <Button
              title={frozen ? 'End and refund' : 'Request cancellation'}
              tone="danger"
              compact
              full={false}
              loading={proposeCancel.isPending}
              onPress={() => proposeCancel.mutate()}
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </>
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
