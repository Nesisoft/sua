import { useState } from 'react';
import { Text, View } from 'react-native';
import { Dialog, Portal, TouchableRipple } from 'react-native-paper';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CONDUCT_COMPLAINT_CATEGORIES,
  REVIEW_REPORT_REASONS,
  REVIEW_REPORT_REASON_LABELS,
  WELFARE_REPORT_CATEGORIES,
  type ReviewReportReason,
  type ConductComplaintCategory,
  type DisputeDto,
  type WelfareReportCategory,
  type WelfareReportDto,
} from '@sua/shared';
import { useApi } from '../provider';
import { useToast } from '../ui/toast';
import { qk } from '../query/keys';
import { useDispute, useMyWelfareReports } from '../query/hooks';
import { loadState } from '../query/load-state';
import {
  EmergencyContactsList,
  IMMEDIATE_DANGER_CONTACT_IDS,
  useEmergencyContacts,
} from '../support/emergency';
import {
  AlertNote,
  Button,
  Card,
  Chip,
  Field,
  Icon,
  IconTile,
  Label,
  EmptyState,
  Loading,
  Muted,
  SkeletonCard,
  StatusBadge,
} from '../ui';
import { colors, fonts, styles } from '../theme';

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

/**
 * Raise a dispute on a session (either party).
 *
 * `variant="no_access"` is the family contesting a "nobody was home" claim,
 * which is a different thing to say than "the lesson went badly" — so it gets
 * its own wording, and it names the consequence, because the claim otherwise
 * pays the tutor a share of a lesson the family says they were waiting for.
 */
export function ReportProblemButton({
  sessionId,
  variant = 'problem',
}: {
  sessionId: string;
  variant?: 'problem' | 'no_access';
}) {
  const noAccess = variant === 'no_access';
  const title = noAccess ? 'We were home — contest this' : 'Report a problem';
  const blurb = noAccess
    ? 'Your tutor recorded that nobody was home, which pays them part of the lesson fee. If that is wrong, tell us now — this holds the payment while our team looks at it.'
    : 'Tell us what went wrong with this session. This pauses settlement while our team reviews.';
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
      <Button title={title} tone="danger" icon="alert-circle-outline" onPress={() => setOpen(true)} />
      <Portal>
        <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>{title}</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Muted>{blurb}</Muted>
            <Field
              label="What happened?"
              value={reason}
              onChangeText={setReason}
              multiline
              placeholder={noAccess ? 'e.g. we were home all afternoon and nobody came' : 'Describe the issue'}
            />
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
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<WelfareReportCategory>('welfare');
  const [detail, setDetail] = useState('');
  const emergency = useEmergencyContacts(IMMEDIATE_DANGER_CONTACT_IDS);

  const file = useMutation({
    mutationFn: () => api.createWelfareReport({ category, detail: detail.trim(), wardId, contractId }),
    onSuccess: async () => {
      toast.success('Reported — our safeguarding team will review this today');
      setOpen(false);
      setDetail('');
      setCategory('welfare');
      await qc.invalidateQueries({ queryKey: qk.welfareReports });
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
            {/* Fetched in this component's BODY, not inside the Portal: Paper
                mounts Portal children above SuaProvider, so a hook in here
                throws and takes the screen down. */}
            <EmergencyContactsList
              contacts={emergency}
              lead="If a child is in immediate danger, call one of these first, then report here."
              onError={(m) => toast.error(m)}
            />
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

/**
 * Report a review showing on a tutor's profile (Apple guideline 1.2).
 *
 * A tutor reports reviews about them; a parent can report any they can see.
 * Reporting does not take a review down: Sua's team decides, because the tutor
 * is the subject of every review and could otherwise remove every critical one.
 */
export function ReportReviewButton({ reviewId }: { reviewId: string }) {
  const api = useApi();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReviewReportReason | null>(null);
  const [sent, setSent] = useState(false);

  const report = useMutation({
    mutationFn: (r: ReviewReportReason) => api.reportReview(reviewId, r),
    onSuccess: (res) => {
      toast.success(
        res.reported ? "Thank you. We'll look at this review." : "You've reported this review already. We're looking at it.",
      );
      setSent(true);
      setOpen(false);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  if (sent) {
    return <Muted style={{ fontSize: 12, alignSelf: 'flex-end' }}>Reported. Sua will look at it.</Muted>;
  }

  return (
    <>
      {/* A quiet link, not a button: reporting is the rare case on a list
          people mostly read. */}
      <TouchableRipple
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Report this review"
        style={{ alignSelf: 'flex-end', borderRadius: 8, paddingVertical: 6, paddingHorizontal: 8 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="flag-outline" size={14} color={colors.muted} />
          <Text style={{ fontFamily: fonts.medium, fontSize: 12.5, color: colors.muted }}>Report</Text>
        </View>
      </TouchableRipple>
      <Portal>
        <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Report this review</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Muted>
              What is wrong with it? Sua will look at it and take it down if it breaks our rules for reviews. Reporting
              it does not take it down on its own.
            </Muted>
            <View style={{ gap: 8 }}>
              {REVIEW_REPORT_REASONS.map((r) => (
                <Chip key={r} label={REVIEW_REPORT_REASON_LABELS[r]} active={reason === r} onPress={() => setReason(r)} />
              ))}
            </View>
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setOpen(false)} />
            <Button
              title="Report"
              tone="danger"
              compact
              full={false}
              disabled={!reason}
              loading={report.isPending}
              onPress={() => reason && report.mutate(reason)}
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

/**
 * The concerns THIS user has raised about a child, and where each one got to.
 *
 * Every verified tutor signs a declaration promising to report concerns through
 * the app. Before this screen, that path swallowed them: no acknowledgement, no
 * status, no word when a human closed it — which is how a reporter concludes
 * nothing happened and escalates somewhere else, or files the same concern again.
 *
 * What it deliberately does NOT show is as load-bearing as what it does. The
 * narrative is decrypted on exactly one admin-only endpoint and never comes back
 * here; the outcome and the reviewing admin are withheld by `listMine` (telling a
 * tutor a family was referred to an outside agency puts them in the family's home
 * holding information about it). The reporter learns that it arrived and that it
 * was reviewed — which is what they actually need to trust the path.
 */
export function MyWelfareReportsView() {
  const reports = useMyWelfareReports();
  const state = loadState(reports);

  if (state === 'loading') {
    return (
      <View style={{ gap: 12 }}>
        <SkeletonCard />
        <SkeletonCard />
      </View>
    );
  }

  if (state === 'error') {
    return (
      <Card>
        <Muted>We couldn&rsquo;t load your reports just now. Check your connection and try again.</Muted>
        <Button title="Try again" tone="ghost" onPress={() => void reports.refetch()} />
      </Card>
    );
  }

  const rows = reports.data ?? [];

  return (
    <View style={{ gap: 12 }}>
      <AlertNote tone="info" icon="information-outline">
        Reports go to Sua&rsquo;s safeguarding team for same-day review. The family is
        never told who raised a concern, and your sessions carry on as normal.
      </AlertNote>

      {rows.length === 0 ? (
        <EmptyState
          icon="shield-check-outline"
          text="You haven’t reported any concerns. If something about a child worries you, tell us — you don’t need to be certain."
        />
      ) : (
        rows.map((r) => <WelfareReportCard key={r.id} report={r} />)
      )}
    </View>
  );
}

function WelfareReportCard({ report }: { report: WelfareReportDto }) {
  const done = report.status === 'resolved';
  // "Open" is queue language. The reporter needs to know it arrived and that
  // somebody is on it, which is the same fact in words they'd use.
  const label = done ? 'Reviewed' : report.status === 'reviewing' ? 'Being reviewed' : 'Received';
  const when = new Date(report.createdAt).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return (
    <Card>
      <View style={styles.row}>
        <IconTile icon={done ? 'shield-check-outline' : 'shield-alert-outline'} tone={done ? 'brandSoft' : 'accent'} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3} numberOfLines={1}>
            {report.category.charAt(0).toUpperCase() + report.category.slice(1)}
            {report.wardName ? ` · ${report.wardName}` : ''}
          </Text>
          <Muted>Reported {when}</Muted>
        </View>
        <StatusBadge status={label} tone={done ? 'approved' : 'open'} />
      </View>
      <Muted>
        {done
          ? 'Our safeguarding team has reviewed this. We don’t share what was decided — it can involve the family’s private circumstances.'
          : 'With our safeguarding team. We’ll let you know once it has been reviewed.'}
      </Muted>
    </Card>
  );
}
