import { useState } from 'react';
import { Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CONDUCT_COMPLAINT_CATEGORIES,
  WELFARE_REPORT_CATEGORIES,
  type ConductComplaintCategory,
  type DisputeDto,
  type WelfareReportCategory,
} from '@sua/shared';
import { useApi } from '../provider';
import { useToast } from '../ui/toast';
import { qk } from '../query/keys';
import { useDispute } from '../query/hooks';
import {
  AlertNote,
  Button,
  Card,
  Chip,
  Field,
  IconTile,
  Label,
  Loading,
  Muted,
  StatusBadge,
} from '../ui';
import { colors, fonts, styles } from '../theme';

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

/** Raise a dispute on a logged/verified session (either party). */
export function ReportProblemButton({ sessionId }: { sessionId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  const raise = useMutation({
    mutationFn: () => api.raiseDispute(sessionId, reason.trim()),
    onSuccess: async () => {
      toast.success('Reported — our team will review');
      setOpen(false);
      setReason('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.disputes }),
        qc.invalidateQueries({ queryKey: qk.sessions }),
        // Opening a dispute freezes settlement, which the wallet reflects.
        qc.invalidateQueries({ queryKey: qk.wallet }),
      ]);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  return (
    <>
      <Button title="Report a problem" tone="danger" icon="alert-circle-outline" onPress={() => setOpen(true)} />
      <Portal>
        <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Report a problem</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Muted>Tell us what went wrong with this session. This pauses settlement while our team reviews.</Muted>
            <Field label="What happened?" value={reason} onChangeText={setReason} multiline placeholder="Describe the issue" />
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setOpen(false)} />
            <Button title="Submit" tone="danger" compact full={false} loading={raise.isPending} disabled={reason.trim().length < 4} onPress={() => raise.mutate()} />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </>
  );
}

/**
 * Report a welfare concern about a CHILD or HOUSEHOLD (tutor-facing).
 *
 * This is the path every verified tutor's signed child-safety declaration
 * promises — "report it to Sua immediately through the app". It is the mirror of
 * ReportConcernButton, which reports a concern ABOUT A TUTOR.
 *
 * Filing alerts Sua's safeguarding team for same-day review and nothing else:
 * the family is not notified and no sessions are cancelled, so a tutor can raise
 * something they are unsure about without it rebounding on the child.
 */
export function ReportWelfareConcernButton({
  wardId,
  contractId,
  label = 'Report a concern about a child',
}: {
  wardId?: string;
  contractId?: string;
  label?: string;
}) {
  const api = useApi();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<WelfareReportCategory>('welfare');
  const [detail, setDetail] = useState('');

  const file = useMutation({
    mutationFn: () => api.createWelfareReport({ category, detail: detail.trim(), wardId, contractId }),
    onSuccess: () => {
      toast.success('Reported — our safeguarding team will review this today');
      setOpen(false);
      setDetail('');
      setCategory('welfare');
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  return (
    <>
      <Button title={label} tone="danger" icon="shield-alert-outline" onPress={() => setOpen(true)} />
      <Portal>
        <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Report a concern about a child</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <AlertNote tone="info" icon="information-outline">
              If a child is in immediate danger, contact the police or Ghana&apos;s Domestic Violence
              and Victim Support Unit first, then report here.
            </AlertNote>
            <View style={{ gap: 8 }}>
              <Label>Type</Label>
              <View style={styles.row}>
                {WELFARE_REPORT_CATEGORIES.map((c) => (
                  <Chip key={c} label={c.charAt(0).toUpperCase() + c.slice(1)} active={category === c} onPress={() => setCategory(c)} />
                ))}
              </View>
            </View>
            <Field
              label="What did you see or hear?"
              value={detail}
              onChangeText={setDetail}
              multiline
              placeholder="Describe what you observed, when, and who was present. Stick to what you saw rather than conclusions."
            />
            <AlertNote tone="danger" icon="shield-alert">
              Reviewed by our safeguarding team the same day. The family is not told you reported,
              and your sessions carry on as normal.
            </AlertNote>
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setOpen(false)} />
            <Button
              title="Send report"
              tone="danger"
              compact
              full={false}
              loading={file.isPending}
              disabled={detail.trim().length < 10}
              onPress={() => file.mutate()}
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </>
  );
}

/** File a conduct/safeguarding complaint about a teacher (parent-facing). */
export function ReportConcernButton({ teacherId, label = 'Report a concern' }: { teacherId: string; label?: string }) {
  const api = useApi();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<ConductComplaintCategory>('conduct');
  const [detail, setDetail] = useState('');

  const file = useMutation({
    mutationFn: () => api.fileComplaint({ teacherId, category, detail: detail || undefined }),
    onSuccess: () => {
      toast.success('Thank you — our safeguarding team will review');
      setOpen(false);
      setDetail('');
      setCategory('conduct');
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const welfare = category === 'welfare' || category === 'safety';

  return (
    <>
      <Button title={label} tone="danger" icon="shield-alert-outline" onPress={() => setOpen(true)} />
      <Portal>
        <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Report a concern</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <View style={{ gap: 8 }}>
              <Label>Type</Label>
              <View style={styles.row}>
                {CONDUCT_COMPLAINT_CATEGORIES.map((c) => (
                  <Chip key={c} label={c.charAt(0).toUpperCase() + c.slice(1)} active={category === c} onPress={() => setCategory(c)} />
                ))}
              </View>
            </View>
            <Field label="Details (optional)" value={detail} onChangeText={setDetail} multiline placeholder="What happened?" />
            {welfare ? (
              <AlertNote tone="danger" icon="shield-alert">A welfare/safety report is escalated to our senior team the same day.</AlertNote>
            ) : (
              <AlertNote tone="info" icon="information-outline">Conduct reports are reviewed by our trust & safety team.</AlertNote>
            )}
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setOpen(false)} />
            <Button title="Submit" tone="danger" compact full={false} loading={file.isPending} onPress={() => file.mutate()} />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </>
  );
}

export function DisputeCard({ dispute, onPress }: { dispute: DisputeDto; onPress?: () => void }) {
  const resolved = dispute.status === 'resolved' || dispute.status === 'withdrawn';
  return (
    <Card onPress={onPress}>
      <View style={styles.row}>
        <IconTile icon={resolved ? 'check-circle-outline' : 'alert-circle-outline'} tone={resolved ? 'brandSoft' : 'danger'} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3} numberOfLines={1}>{dispute.reason}</Text>
          <Muted>{new Date(dispute.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · {dispute.raisedRole}</Muted>
        </View>
        <StatusBadge status={dispute.status} />
      </View>
    </Card>
  );
}

/** Full dispute view: status, reason, snapshotted evidence, add-statement + withdraw. */
export function DisputeDetailView({ id }: { id: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const dispute = useDispute(id);
  const [statement, setStatement] = useState('');

  const refresh = () => qc.invalidateQueries({ queryKey: qk.dispute(id) });

  const addEvidence = useMutation({
    mutationFn: () => api.addDisputeEvidence(id, statement.trim()),
    onSuccess: async () => {
      toast.success('Statement added');
      setStatement('');
      await refresh();
    },
    onError: (err) => toast.error(messageOf(err)),
  });
  const withdraw = useMutation({
    mutationFn: () => api.withdrawDispute(id),
    onSuccess: async () => {
      toast.success('Dispute withdrawn');
      await Promise.all([refresh(), qc.invalidateQueries({ queryKey: qk.disputes })]);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  if (dispute.isLoading || !dispute.data) return <Loading />;
  const d = dispute.data;
  const active = d.status !== 'resolved' && d.status !== 'withdrawn';

  return (
    <>
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.h2}>Dispute</Text>
          <StatusBadge status={d.status} />
        </View>
        <Muted style={{ color: colors.inkSoft }}>{d.reason}</Muted>
        {d.resolution !== 'none' ? (
          <AlertNote tone="info" icon="gavel">
            Resolved: {d.resolution.replace(/_/g, ' ')}
            {d.refundMinor > 0 ? ` · refund ${d.refundMinor / 100} GHS` : ''}
          </AlertNote>
        ) : null}
      </Card>

      <Label>Evidence on file</Label>
      {d.evidence.length === 0 ? (
        <Card><Muted>No evidence snapshotted yet.</Muted></Card>
      ) : (
        d.evidence.map((e) => (
          <Card key={e.id}>
            <View style={styles.row}>
              <IconTile icon="file-document-outline" tone="sand" />
              <View style={{ flex: 1 }}>
                <Text style={styles.h3}>{e.evidenceType.replace(/_/g, ' ')}</Text>
                <Muted>{new Date(e.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</Muted>
              </View>
            </View>
          </Card>
        ))
      )}

      {active && (
        <Card style={{ gap: 10 }}>
          <Field label="Add a statement" value={statement} onChangeText={setStatement} multiline placeholder="Add more detail for the review" />
          <Button title="Add statement" primary loading={addEvidence.isPending} disabled={statement.trim().length < 4} onPress={() => addEvidence.mutate()} />
          <Button title="Withdraw dispute" tone="ghost" loading={withdraw.isPending} onPress={() => withdraw.mutate()} />
        </Card>
      )}
    </>
  );
}
