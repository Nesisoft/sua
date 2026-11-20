import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, MessagesSquare } from 'lucide-react';
import {
  DISPUTE_RESOLUTIONS,
  splitCommission,
  type DisputeEvidenceDto,
  type DisputeResolution,
  type DisputeSettlementPreviewDto,
} from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, money, statusVariant } from '@/lib/format';
import { IdTag, Loading, PageHeader } from '@/components/common';
import { ContractName, UserName } from '@/components/pickers';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const ACTIVE = ['open', 'evidence_gathering', 'under_review'];

export function DisputeDetail() {
  const { disputeId = '' } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [resolution, setResolution] = useState<DisputeResolution>('teacher_favour');
  const [refundGhs, setRefundGhs] = useState('');
  const [note, setNote] = useState('');

  const key = ['admin', 'dispute-detail', disputeId];
  const detailQ = useQuery({ queryKey: key, queryFn: () => api.getDispute(disputeId), enabled: !!disputeId });
  const preview = detailQ.data?.settlement ?? null;

  async function submit() {
    // Validated before it is sent, because a money field that reaches the
    // server as `null` slips past `@IsOptional` and silently applies a default
    // — the lesson from the commission-bps match-dialog defect.
    let refundMinor: number | undefined;
    if (resolution === 'partial_refund') {
      refundMinor = Math.round(parseFloat(refundGhs.replace(/,/g, '')) * 100);
      if (!Number.isFinite(refundMinor) || refundMinor <= 0) {
        toast.error('Enter the refund as a plain amount, e.g. 40.00');
        return;
      }
      if (preview && refundMinor > preview.maxRefundMinor) {
        toast.error(`The most you can refund here is ${money(preview.maxRefundMinor)}`);
        return;
      }
    }
    setBusy(true);
    try {
      await api.resolveDispute(disputeId, {
        resolution,
        refundMinor,
        rulingNote: note.trim() || undefined,
      });
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ['admin', 'disputes'] });
      toast.success('Dispute resolved');
      setOpen(false);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (detailQ.isLoading || !detailQ.data) {
    return (
      <>
        <Button variant="ghost" size="sm" onClick={() => navigate('/disputes')}>
          <ArrowLeft className="size-4" /> Back to disputes
        </Button>
        {detailQ.isError ? <p className="mt-4 text-sm text-destructive">Couldn’t load this dispute.</p> : <Loading />}
      </>
    );
  }
  const d = detailQ.data;
  const canResolve = ACTIVE.includes(d.status);

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={() => navigate('/disputes')}>
        <ArrowLeft className="size-4" /> Back to disputes
      </Button>
      <PageHeader
        title="Dispute"
        description={`Raised by the ${d.raisedRole} · ${dateTime(d.createdAt)}`}
        actions={
          <Badge variant={statusVariant(d.status)} className="capitalize">
            {humanize(d.status)}
          </Badge>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Reason</CardTitle>
            </CardHeader>
            <CardContent className="pt-0 text-sm">{d.reason}</CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Evidence ({d.evidence.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-0">
              {d.evidence.length === 0 ? (
                <p className="text-sm text-muted-foreground">No evidence snapshotted.</p>
              ) : (
                d.evidence.map((e) => <EvidenceItem key={e.id} evidence={e} />)
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              <Row label="Raised by" value={<UserName id={d.raisedBy} />} />
              <Row label="Contract" value={<ContractName id={d.contractId} />} />
              <Row label="Session" value={<IdTag id={d.sessionId} />} />
              <Row label="Resolution" value={<span className="capitalize">{humanize(d.resolution)}</span>} />
              {d.refundMinor > 0 && <Row label="Refund" value={money(d.refundMinor)} />}
              {d.resolvedBy && <Row label="Resolved by" value={<UserName id={d.resolvedBy} />} />}
              {d.resolvedAt && <Row label="Resolved" value={dateTime(d.resolvedAt)} />}
              {d.rulingNote && (
                <div className="pt-1">
                  <div className="text-muted-foreground">Ruling note</div>
                  <p className="mt-0.5">{d.rulingNote}</p>
                </div>
              )}
              <div className="pt-1">
                <Link
                  to={`/conversations?contractId=${d.contractId}`}
                  className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                >
                  <MessagesSquare className="size-3.5" /> View conversation (audited)
                </Link>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Ruling</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0">
              <Button className="w-full" disabled={busy || !canResolve} onClick={() => setOpen(true)}>
                Resolve dispute
              </Button>
              {!canResolve && <p className="pt-1 text-xs text-muted-foreground">This dispute is already closed.</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Resolve dispute</DialogTitle>
            <DialogDescription>
              The ruling posts through the double-entry ledger for the session in dispute (refunds land in refund
              clearing; MoMo reversal to the parent is a manual ops step).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="resolution">Resolution</Label>
              <select
                id="resolution"
                value={resolution}
                onChange={(e) => setResolution(e.target.value as DisputeResolution)}
                className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {DISPUTE_RESOLUTIONS.map((r) => (
                  <option key={r} value={r}>
                    {humanize(r)}
                  </option>
                ))}
              </select>
            </div>
            {resolution === 'partial_refund' && (
              <div className="space-y-1.5">
                <Label htmlFor="refund">Refund to parent (GHS)</Label>
                <Input
                  id="refund"
                  inputMode="decimal"
                  placeholder="e.g. 40.00"
                  value={refundGhs}
                  onChange={(e) => setRefundGhs(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {preview
                    ? `Greater than 0, up to ${money(preview.maxRefundMinor)}.`
                    : 'Greater than 0 and less than the session gross.'}
                </p>
              </div>
            )}
            <SettlementSplit preview={preview} resolution={resolution} refundGhs={refundGhs} />
            <div className="space-y-1.5">
              <Label htmlFor="note">Ruling note</Label>
              <Input id="note" placeholder="Rationale for the decision" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button disabled={busy || (resolution === 'partial_refund' && !refundGhs.trim())} onClick={submit}>
              Apply ruling
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function EvidenceItem({ evidence }: { evidence: DisputeEvidenceDto }) {
  return (
    <div className="rounded-md border p-3">
      <div className="mb-2 flex items-center justify-between">
        <Badge variant="outline" className="capitalize">
          {humanize(evidence.evidenceType)}
        </Badge>
        <span className="text-xs text-muted-foreground">{dateTime(evidence.createdAt)}</span>
      </div>
      <dl className="space-y-1.5 text-sm">
        {Object.entries(evidence.snapshot).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[8rem_1fr] gap-2">
            <dt className="text-muted-foreground">{humanize(k)}</dt>
            <dd className="min-w-0">{renderValue(v)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function renderValue(v: unknown): ReactNode {
  if (v === null || v === undefined || v === '') return <span className="text-muted-foreground">—</span>;
  if (typeof v === 'object') {
    return (
      <pre className="max-h-56 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(v, null, 2)}</pre>
    );
  }
  return <span className="break-words">{String(v)}</span>;
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

/**
 * What this ruling will actually move, as the operator picks it.
 *
 * Every number here comes from the server's own `settlement` preview — the side
 * that will post the ledger entries — rather than being re-derived from the
 * session amount. That matters most on a contested "nobody was home": only the
 * no-access compensation share is ever in play there, and an operator typing a
 * refund against the full lesson would hand the tutor most of a lesson they did
 * not teach.
 */
function SettlementSplit({
  preview,
  resolution,
  refundGhs,
}: {
  preview: DisputeSettlementPreviewDto | null;
  resolution: DisputeResolution;
  refundGhs: string;
}) {
  if (!preview || preview.sessionAmountMinor === null) return null;
  const noAccess = preview.statusAtDispute === 'no_access';
  const typed = Math.round(parseFloat(refundGhs.replace(/,/g, '')) * 100);
  const refund = Number.isFinite(typed) && typed > 0 ? Math.min(typed, preview.maxRefundMinor) : 0;

  let rows: Array<[string, string]>;
  // A full refund returns what escrow actually holds for the lesson. In a month
  // the family paid short that can be less than the lesson, or nothing.
  const fullRefund = preview.fullRefundMinor ?? preview.sessionAmountMinor;
  const shortNote =
    resolution === 'full_refund' && fullRefund < preview.sessionAmountMinor
      ? fullRefund === 0
        ? `Nothing was paid in for this lesson, so nothing goes back. The lesson is still cancelled and the tutor is paid nothing for it.`
        : `Only ${money(fullRefund)} of this ${money(preview.sessionAmountMinor)} lesson was paid in, so that is what goes back. The tutor is paid nothing for it.`
      : null;
  if (resolution === 'full_refund') {
    rows = [
      ['Family gets back', money(fullRefund)],
      ['Tutor keeps', money(0)],
      ['Lesson', 'Cancelled'],
    ];
  } else if (resolution === 'partial_refund') {
    const { commissionMinor, netMinor } = splitCommission(
      preview.poolMinor - refund,
      preview.commissionBps,
    );
    rows = [
      ['Family gets back', money(refund)],
      ['Tutor gets', money(netMinor)],
      ['Sua commission', money(commissionMinor)],
    ];
  } else {
    rows = [
      ['Family gets back', money(0)],
      ['Tutor gets', money(preview.teacherFavourMinor)],
    ];
  }

  return (
    <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
      <p className="mb-2 font-medium">This ruling moves</p>
      {noAccess && resolution !== 'full_refund' && (
        <p className="mb-2 text-xs text-muted-foreground">
          Contested &ldquo;nobody was home&rdquo; claim. Only the compensation share (
          {money(preview.poolMinor)} of {money(preview.sessionAmountMinor)}) is in play — the rest of the
          lesson never left escrow and stays as the family&rsquo;s credit.
        </p>
      )}
      <dl className="space-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {shortNote && <p className="mt-2 text-xs text-muted-foreground">{shortNote}</p>}
    </div>
  );
}
