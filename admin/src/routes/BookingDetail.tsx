import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { humanize, money, pctToBps, statusVariant } from '@/lib/format';
import { IdTag, Loading, PageHeader } from '@/components/common';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function BookingDetail() {
  const { bookingId = '' } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [commissionPct, setCommissionPct] = useState('');
  const [startDate, setStartDate] = useState('');
  const [reason, setReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [initiatedBy, setInitiatedBy] = useState<'parent' | 'teacher'>('parent');

  const key = ['admin', 'booking-detail', bookingId];
  const detailQ = useQuery({ queryKey: key, queryFn: () => api.getBookingDetail(bookingId), enabled: !!bookingId });

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ['admin', 'bookings'] });
      toast.success(done);
      setConfirmOpen(false);
      setRejectOpen(false);
      setCancelOpen(false);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  function submitConfirm() {
    // Commission is entered as a PERCENT (e.g. 15 = 15%) and converted to basis
    // points for the API — matching the fee-rule editor, so an operator can't
    // mistake "15" for 0.15%. Validate client-side: a malformed entry (e.g. a
    // thousands separator) would otherwise become NaN → JSON null, which the
    // backend's @IsOptional skips — silently applying the fee-rule default
    // instead of the intended override, with a misleading success toast.
    const raw = commissionPct.trim();
    let bps: number | undefined;
    if (raw) {
      const pct = Number(raw);
      if (Number.isNaN(pct) || pct < 0 || pct > 100) {
        toast.error('Commission must be a percentage between 0 and 100.');
        return;
      }
      bps = pctToBps(raw); // "15" → 1500
    }
    void run(
      () => api.confirmMatch(bookingId, { commissionBps: bps, startDate: startDate.trim() ? startDate : undefined }),
      'Match confirmed — contract created',
    );
  }

  if (detailQ.isLoading || !detailQ.data) {
    return (
      <>
        <Button variant="ghost" size="sm" onClick={() => navigate('/bookings')}>
          <ArrowLeft className="size-4" /> Back to queue
        </Button>
        {detailQ.isError ? <p className="mt-4 text-sm text-destructive">Couldn’t load this booking.</p> : <Loading />}
      </>
    );
  }
  const b = detailQ.data;
  const canMatch = b.status === 'matching' || b.status === 'matched';
  const canCancelContract =
    !!b.contractId && ['pending', 'trial', 'active'].includes(b.contractStatus ?? '');

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={() => navigate('/bookings')}>
        <ArrowLeft className="size-4" /> Back to queue
      </Button>
      <PageHeader
        title="Booking match"
        description={`${b.durationMonths} month${b.durationMonths === 1 ? '' : 's'} · ${b.lines.length} line${b.lines.length === 1 ? '' : 's'}`}
        actions={
          <Badge variant={statusVariant(b.status)} className="capitalize">
            {humanize(b.status)}
          </Badge>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Booking lines</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {b.lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">No lines.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Session covers</TableHead>
                      <TableHead>Level</TableHead>
                      <TableHead>Mode</TableHead>
                      <TableHead className="text-center">Hrs/session</TableHead>
                      <TableHead className="text-center">Sessions/wk</TableHead>
                      <TableHead className="text-right">Rate</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {b.lines.map((line, i) => (
                      <TableRow key={`${line.wardId}-${i}`}>
                        <TableCell className="font-medium">
                          {line.subjectNames.length ? line.subjectNames.join(', ') : line.subjectName}
                        </TableCell>
                        <TableCell>{line.levelCode ?? '—'}</TableCell>
                        <TableCell className="capitalize">{humanize(line.mode)}</TableCell>
                        <TableCell className="text-center">{line.hoursPerSession}</TableCell>
                        <TableCell className="text-center">{line.sessionsPerWeek}</TableCell>
                        <TableCell className="text-right font-medium">{money(line.hourlyRateMinor, b.currency)}/hr</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {b.wardDiscounts.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Multi-ward discounts</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <ul className="space-y-1.5 text-sm">
                  {b.wardDiscounts.map((w) => (
                    <li key={w.wardId} className="flex justify-between">
                      <span>Ward #{w.wardIndex}</span>
                      <span className="font-medium">{(w.discountBps / 100).toFixed(w.discountBps % 100 ? 2 : 0)}% off</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-muted-foreground">
                  Indicative monthly saving {money(b.projectedDiscountMinor, b.currency)} — applied at settlement.
                </p>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              <Row label="Parent" value={b.parentName ?? <IdTag id={b.parentId} />} />
              <Row label="Teacher" value={b.teacherName ?? <IdTag id={b.teacherId} />} />
              <Row label="Duration" value={`${b.durationMonths} month${b.durationMonths === 1 ? '' : 's'}`} />
              <Row label="Estimated total" value={money(b.estimatedTotalMinor, b.currency)} />
              <Row label="Booking fee" value={money(b.bookingFeeMinor, b.currency)} />
              {b.contractStatus && (
                <Row
                  label="Contract"
                  value={
                    <Badge variant={statusVariant(b.contractStatus)} className="capitalize">
                      {humanize(b.contractStatus)}
                    </Badge>
                  }
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Match decision</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0">
              <Button className="w-full" disabled={busy || !canMatch} onClick={() => setConfirmOpen(true)}>
                Confirm match
              </Button>
              <Button variant="ghost" className="w-full text-destructive" disabled={busy || !canMatch} onClick={() => setRejectOpen(true)}>
                Reject (refund)
              </Button>
              {!canMatch && <p className="pt-1 text-xs text-muted-foreground">No match action in the current status.</p>}
            </CardContent>
          </Card>

          {b.contractId && <MeetingPointAccess contractId={b.contractId} />}

          {canCancelContract && (
            <Card>
              <CardHeader>
                <CardTitle>Cancel contract</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 pt-0">
                <p className="text-xs text-muted-foreground">
                  Force-cancels this contract (bypasses counter-party approval). Future sessions stop; unused escrow is
                  refunded, minus a one-session penalty only when attributed to the parent after the trial window.
                </p>
                <Button variant="ghost" className="w-full text-destructive" disabled={busy} onClick={() => setCancelOpen(true)}>
                  Cancel contract
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* confirm dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm match</DialogTitle>
            <DialogDescription>
              Sets the contract commission and start date, then creates the pending contract. Leave fields blank to use the fee-rule defaults (commission) and today (start date).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="commissionPct">Commission (%)</Label>
              <Input
                id="commissionPct"
                inputMode="decimal"
                placeholder="e.g. 15 = 15% (default)"
                value={commissionPct}
                onChange={(e) => setCommissionPct(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="startDate">Start date</Label>
              <Input id="startDate" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={submitConfirm}>
              Confirm match
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* reject dialog */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject booking</DialogTitle>
            <DialogDescription>
              No suitable teacher match — the booking is refunded (fee reversed to refund clearing) and the scaffold contract is cancelled.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reason">Reason (optional)</Label>
            <Input id="reason" placeholder="e.g. No teacher available for this subject" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => run(() => api.rejectMatch(bookingId, { reason: reason.trim() || undefined }), 'Booking rejected & refunded')}
            >
              Reject & refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* cancel-contract dialog */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel contract</DialogTitle>
            <DialogDescription>
              Force-cancels the contract. “On behalf of” drives the money rule: a parent-attributed cancel after the
              trial window carries a one-session penalty (paid to the teacher); teacher-attributed or within-trial
              carries none. Delivered sessions stay settled.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>On behalf of</Label>
              <div className="flex gap-2">
                {(['parent', 'teacher'] as const).map((who) => (
                  <Button
                    key={who}
                    type="button"
                    variant={initiatedBy === who ? 'default' : 'outline'}
                    size="sm"
                    className="flex-1 capitalize"
                    onClick={() => setInitiatedBy(who)}
                  >
                    {who}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cancelReason">Reason (optional)</Label>
              <Input id="cancelReason" placeholder="e.g. Parent requested by phone" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)} disabled={busy}>
              Keep contract
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                run(
                  () => api.cancelContract(b.contractId as string, { initiatedBy, reason: cancelReason.trim() || undefined }),
                  'Contract cancelled',
                )
              }
            >
              Cancel contract
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

/**
 * Who had this family's location, and from when.
 *
 * The Privacy Policy (§3a) commits Sua to being able to answer exactly that if
 * a family ever raises a concern. This card is that answer — and it carries
 * **no coordinates and no phone number**, because the same section says the
 * location goes to "the matched tutor only". Widening it to every console user
 * would make the published text untrue.
 */
function MeetingPointAccess({ contractId }: { contractId: string }) {
  const api = useApi();
  const q = useQuery({
    queryKey: ['admin', 'meeting-point-access', contractId],
    queryFn: () => api.getMeetingPointAccess(contractId),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Location disclosure</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 pt-0 text-sm">
        {q.isPending && <p className="text-xs text-muted-foreground">Loading…</p>}
        {q.isError && <p className="text-xs text-destructive">{messageOf(q.error)}</p>}
        {q.data && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Needs a location</span>
              <Badge variant={q.data.needsLocation ? 'default' : 'secondary'}>
                {q.data.needsLocation ? 'In person' : 'Virtual only'}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Pin set</span>
              <Badge variant={q.data.hasLocation ? 'default' : 'secondary'}>
                {q.data.hasLocation ? (q.data.hasLabel ? 'Yes, with a note' : 'Yes') : 'Not yet'}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Currently shared</span>
              <Badge variant={q.data.disclosed ? 'default' : 'secondary'}>
                {q.data.disclosed ? 'Yes' : 'No'}
              </Badge>
            </div>
            {q.data.locationSetAt && (
              <p className="text-xs text-muted-foreground">
                Last set {new Date(q.data.locationSetAt).toLocaleString()}
              </p>
            )}

            <div className="space-y-1 border-t pt-3">
              <p className="text-xs font-medium">Tutor views ({q.data.reads.length})</p>
              {q.data.reads.length === 0 ? (
                <p className="text-xs text-muted-foreground">No tutor has opened it yet.</p>
              ) : (
                <ul className="space-y-1">
                  {q.data.reads.slice(0, 10).map((r, i) => (
                    <li key={`${r.at}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">{r.actorName ?? <IdTag id={r.actorId} />}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {new Date(r.at).toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {q.data.reads.length > 10 && (
                <p className="text-xs text-muted-foreground">
                  Showing the 10 most recent of {q.data.reads.length}.
                </p>
              )}
            </div>

            <p className="text-xs text-muted-foreground">
              Coordinates and phone numbers are shown to the two parties only —
              never here.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
