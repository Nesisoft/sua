import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Phone } from 'lucide-react';
import type { DirectoryContractDto, RefundDto, RefundSentFrom, SessionDto } from '@sua/shared';
import { refundReasonLabel } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, money } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { ChoiceButtons } from '@/components/choice-buttons';
import { ContractPicker } from '@/components/pickers';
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

/**
 * Money Sua owes back to parents.
 *
 * Paying a refund is a manual mobile-money transfer — there is no parent wallet to
 * pay from — so this queue IS the mechanism. Marking one paid posts the ledger
 * entry that discharges the debt; it does not send anything.
 */
export function Refunds() {
  const api = useApi();
  const qc = useQueryClient();
  const [target, setTarget] = useState<RefundDto | null>(null);
  const [failing, setFailing] = useState<RefundDto | null>(null);
  const [providerRef, setProviderRef] = useState('');
  // No default: where the money came from decides the books, so it is always
  // the operator's answer, never one they forgot to change.
  const [sentFrom, setSentFrom] = useState<RefundSentFrom | null>(null);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [goodwillOpen, setGoodwillOpen] = useState(false);
  const [gwContract, setGwContract] = useState<DirectoryContractDto | null>(null);
  const [gwSession, setGwSession] = useState<SessionDto | null>(null);
  // Only settled lessons qualify: anything earlier is still the dispute route's job.
  const gwSessions = useQuery({
    queryKey: ['admin', 'sessions', 'settled', gwContract?.id],
    queryFn: () => api.listSessions({ contractId: gwContract!.id, status: 'settled' }),
    enabled: !!gwContract,
  });
  const [gwAmountGhs, setGwAmountGhs] = useState('');
  const [gwReason, setGwReason] = useState('');

  const key = ['admin', 'refunds'];
  const owed = useQuery({ queryKey: key, queryFn: () => api.listRefundsOwed() });
  const stuck = useQuery({ queryKey: [...key, 'stuck'], queryFn: () => api.listRefundsStuck() });
  const paid = useQuery({ queryKey: [...key, 'paid'], queryFn: () => api.listRefundsPaid() });
  const summary = useQuery({ queryKey: [...key, 'summary'], queryFn: () => api.refundsSummary() });

  const rows = owed.data ?? [];
  const stuckRows = stuck.data ?? [];
  const paidRows = paid.data ?? [];
  const s = summary.data;

  async function confirmPaid() {
    if (!target) return;
    if (!sentFrom) {
      toast.error('Say where the money was sent from.');
      return;
    }
    if (providerRef.trim().length < 3) {
      toast.error('Enter the mobile-money reference for the transfer you sent.');
      return;
    }
    setBusy(true);
    try {
      await api.markRefundPaid(target.id, { providerRef: providerRef.trim(), sentFrom, note: note.trim() || undefined });
      await qc.invalidateQueries({ queryKey: key });
      // Booked from the company number, the money at the gateway is now Sua's —
      // the treasury figures move with it.
      await qc.invalidateQueries({ queryKey: ['admin', 'treasury'] });
      toast.success('Refund recorded as paid');
      setTarget(null);
      setProviderRef('');
      setSentFrom(null);
      setNote('');
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmFailed() {
    if (!failing) return;
    if (reason.trim().length < 3) {
      toast.error('Say why it could not be sent.');
      return;
    }
    setBusy(true);
    try {
      await api.markRefundFailed(failing.id, reason.trim());
      await qc.invalidateQueries({ queryKey: key });
      toast.success('Marked as failed — the money is still held');
      setFailing(null);
      setReason('');
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmGoodwill() {
    // Validated before it is sent: a money field that reaches the server as
    // `null` slips past `@IsOptional`, which is how a match dialog once applied
    // a 100x-wrong commission while reporting success.
    const amountMinor = Math.round(parseFloat(gwAmountGhs.replace(/,/g, '')) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      toast.error('Enter the amount as a plain figure, e.g. 60.00');
      return;
    }
    if (!gwSession) {
      toast.error('Choose the lesson this is about.');
      return;
    }
    if (gwReason.trim().length < 10) {
      toast.error('Say why Sua is paying this — it goes on the audit record.');
      return;
    }
    setBusy(true);
    try {
      await api.goodwillRefund({
        sessionId: gwSession!.id,
        amountMinor,
        reason: gwReason.trim(),
      });
      await qc.invalidateQueries({ queryKey: key });
      toast.success('Goodwill refund raised — it is now in the queue below');
      setGoodwillOpen(false);
      setGwContract(null);
      setGwSession(null);
      setGwAmountGhs('');
      setGwReason('');
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Refunds"
        description="Money owed back to parents. Sending it is a manual mobile-money transfer; recording it here posts the ledger entry that clears the debt. Oldest first — the family that has waited longest is at the top."
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat
          label="Owed"
          value={s ? money(s.owedMinor) : '—'}
          hint={s ? `${s.owedCount} family/families${s.staleCount ? ` · ${s.staleCount} waiting too long` : ''}` : undefined}
        />
        <Stat
          label="Couldn’t be sent"
          value={s ? money(s.stuckMinor) : '—'}
          hint={s?.stuckCount ? `${s.stuckCount} need a working number` : 'None'}
        />
        <Stat
          label="Longest waiting"
          value={s?.oldestOwedAt ? dateTime(s.oldestOwedAt) : '—'}
          hint={s?.oldestOwedAt ? 'Since this refund was raised' : 'Nothing outstanding'}
        />
        <Stat
          label="Ledger agreement"
          value={s ? (s.driftMinor === 0 ? 'Balanced' : money(s.driftMinor)) : '—'}
          hint="refund_clearing vs this queue"
        />
      </div>

      {/*
        The drift is the number that proves this queue is COMPLETE. refund_clearing
        holds every refund credited and not yet paid, so a non-zero drift means an
        obligation exists in the books with nothing here to act on.
      */}
      {s && s.driftMinor !== 0 && (
        <Card className="mb-6 border-destructive">
          <CardHeader className="flex-row items-center gap-2 space-y-0">
            <AlertTriangle className="h-4 w-4 text-destructive" />
            <CardTitle className="text-destructive">This queue does not match the ledger</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-sm">
            <p>
              <code>refund_clearing</code> holds {money(s.ledgerBalanceMinor)} but this queue accounts for{' '}
              {money(s.owedMinor + s.stuckMinor)} ({money(s.owedMinor)} owed plus {money(s.stuckMinor)} that
              could not be sent) — a difference of <strong>{money(s.driftMinor)}</strong>.
            </p>
            <p className="mt-2 text-muted-foreground">
              A positive difference means money is owed with no row to act on: a refund was credited by a path
              that did not record an obligation. Check Reconciliation and the ledger entries on{' '}
              <code>refund_clearing</code> before paying anything out.
            </p>
          </CardContent>
        </Card>
      )}

      {owed.isLoading ? (
        <Loading label="Loading refunds…" />
      ) : owed.isError ? (
        <ErrorState>Couldn’t load the refunds queue.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>Nothing owed — every refund has been sent.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Parent</TableHead>
                  <TableHead>Send to</TableHead>
                  <TableHead>Why</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Raised</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="font-medium">{r.parentName ?? <IdTag id={r.parentId} />}</div>
                      {r.contractId && <IdTag id={r.contractId} className="text-xs" />}
                    </TableCell>
                    <TableCell>
                      {r.parentPhoneE164 ? (
                        <span className="inline-flex items-center gap-1.5 font-mono text-sm">
                          <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                          {r.parentPhoneE164}
                        </span>
                      ) : (
                        <Badge variant="destructive">No number on file</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {refundReasonLabel(r.reason)}
                    </TableCell>
                    <TableCell className="text-right font-medium">{money(r.amountMinor, r.currency)}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{dateTime(r.createdAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" onClick={() => setTarget(r)} disabled={busy}>
                        Mark paid
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-1 text-destructive"
                        onClick={() => setFailing(r)}
                        disabled={busy}
                      >
                        Couldn’t send
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/*
        Refunds a first attempt could not send. These used to vanish entirely: the
        owed query filters them out, nothing rendered the paid list, and marking one
        paid was refused outright — so a single bad MoMo number parked a family's
        money in refund_clearing with no route back to it anywhere in the console.
        They are still owed; what they need is a working number, not another send.
      */}
      {stuckRows.length > 0 && (
        <Card className="mt-6 border-destructive/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-destructive" />
              Couldn’t be sent
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Still owed, and the money is still held. Ring the family for a number that works, send it, then
              record it here.
            </p>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Parent</TableHead>
                  <TableHead>Send to</TableHead>
                  <TableHead>What went wrong</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Raised</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stuckRows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="font-medium">{r.parentName ?? <IdTag id={r.parentId} />}</div>
                    </TableCell>
                    <TableCell>
                      {r.parentPhoneE164 ? (
                        <span className="inline-flex items-center gap-1.5 font-mono text-sm">
                          <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                          {r.parentPhoneE164}
                        </span>
                      ) : (
                        <Badge variant="destructive">No number on file</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {r.failReason ?? <span className="italic">No reason recorded</span>}
                    </TableCell>
                    <TableCell className="text-right font-medium">{money(r.amountMinor, r.currency)}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{dateTime(r.createdAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" onClick={() => setTarget(r)} disabled={busy}>
                        Mark paid
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/*
        The audit trail of what was actually sent. `listRefundsPaid` existed and
        had no caller, so an operator could record a transfer and never see it
        again — and the one question a family asks ("you said you sent it, when?")
        had no answer in the console. `success` only: a failed send was not paid,
        and those live in the section above.
      */}
      {paidRows.length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="text-base">Recently sent</CardTitle>
            <p className="text-sm text-muted-foreground">
              Transfers ops recorded, newest first. The reference is the only proof the money left.
            </p>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Parent</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Sent</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paidRows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">
                      {r.parentName ?? <IdTag id={r.parentId} />}
                    </TableCell>
                    <TableCell className="font-mono text-sm">
                      {r.paidRef ?? <span className="italic text-muted-foreground">none recorded</span>}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {r.sentFrom === 'company_momo'
                        ? 'Company MoMo'
                        : r.sentFrom === 'paystack'
                          ? 'Paystack'
                          : 'Not recorded'}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {money(r.amountMinor, r.currency)}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{dateTime(r.updatedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/*
        The only route for a family who came to us after the window closed. A
        dispute can only be raised before a session settles, so without this an
        operator taking that call could do nothing at all.
      */}
      <Card className="mt-6">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Put something right after the fact</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              Pay a family back for a lesson that has already settled. Sua absorbs it — the tutor is not
              charged, because the money may already be out of their wallet.
            </p>
          </div>
          <Button variant="outline" onClick={() => setGoodwillOpen(true)} disabled={busy}>
            Raise a goodwill refund
          </Button>
        </CardHeader>
      </Card>

      <Dialog open={goodwillOpen} onOpenChange={(o) => !o && setGoodwillOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Raise a goodwill refund</DialogTitle>
            <DialogDescription>
              Sua pays this out of its own revenue and it joins the queue as a normal refund to send by
              mobile money. The tutor keeps what they were paid. One per lesson.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <ContractPicker
              label="Arrangement"
              value={gwContract}
              onChange={(c) => {
                setGwContract(c);
                setGwSession(null);
              }}
              disabled={busy}
            />
            {gwContract && (
              <div className="space-y-1.5">
                <Label>Lesson</Label>
                {gwSessions.isLoading ? (
                  <p className="text-xs text-muted-foreground">Loading its settled lessons…</p>
                ) : gwSessions.isError ? (
                  <p className="text-xs text-destructive">Could not load its lessons — {messageOf(gwSessions.error)}</p>
                ) : (gwSessions.data ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No settled lessons on this arrangement. A lesson that has not settled yet goes through a dispute
                    instead.
                  </p>
                ) : (
                  <div className="max-h-48 overflow-y-auto rounded-md border border-input">
                    {(gwSessions.data ?? []).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setGwSession(s)}
                        aria-pressed={gwSession?.id === s.id}
                        className={`flex w-full items-center justify-between gap-2 border-b border-input px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted ${
                          gwSession?.id === s.id ? 'bg-primary/10 font-medium' : ''
                        }`}
                      >
                        <span>
                          {dateTime(s.scheduledStart)}
                          <span className="block text-xs font-normal text-muted-foreground">
                            {[s.wardName, s.levelCode, (s.subjectNames ?? []).join(', ')].filter(Boolean).join(' · ') ||
                              'Lesson'}
                          </span>
                        </span>
                        <span className="text-xs">{money(s.amountMinor, s.currency)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="gw-amount">Amount (GHS)</Label>
              <Input
                id="gw-amount"
                inputMode="decimal"
                placeholder="e.g. 60.00"
                value={gwAmountGhs}
                onChange={(e) => setGwAmountGhs(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Capped at what the lesson actually took from the family. For a wasted trip that is only the
                compensation share — the rest never left escrow.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gw-reason">Why</Label>
              <Input
                id="gw-reason"
                placeholder="What the family told us, and what was decided"
                value={gwReason}
                onChange={(e) => setGwReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGoodwillOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              onClick={confirmGoodwill}
              disabled={busy || !gwSession || !gwAmountGhs.trim() || gwReason.trim().length < 10}
            >
              Raise refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!target}
        onOpenChange={(o) => {
          if (!o) {
            setTarget(null);
            setSentFrom(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record the transfer</DialogTitle>
            <DialogDescription>
              Send {target ? money(target.amountMinor, target.currency) : ''} to{' '}
              {target?.parentPhoneE164 ?? 'the parent'} by mobile money FIRST, then record it here. This posts
              the ledger entry that clears the debt — it does not send any money.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Sent from</Label>
              <ChoiceButtons<RefundSentFrom>
                label="Where the money was sent from"
                value={sentFrom}
                onChange={setSentFrom}
                disabled={busy}
                choices={[
                  {
                    value: 'company_momo',
                    label: 'The company MoMo number',
                    hint: 'Sua paid it — the family’s money at Paystack becomes Sua’s own.',
                  },
                  { value: 'paystack', label: 'Paystack', hint: 'A transfer out of the Paystack balance.' },
                ]}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="providerRef">Mobile-money reference</Label>
              <Input
                id="providerRef"
                placeholder="The reference from the transfer you sent"
                value={providerRef}
                onChange={(e) => setProviderRef(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Required. The transfer happens outside Sua, so this is the only proof the family was paid.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="note">Note (optional)</Label>
              <Input id="note" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={confirmPaid} disabled={busy || !sentFrom}>
              Record as paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!failing} onOpenChange={(o) => !o && setFailing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Couldn’t send this refund</DialogTitle>
            <DialogDescription>
              This moves no money — the amount stays in <code>refund_clearing</code> and the family is still
              owed it. It only takes the row off the queue while you chase a working number.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="failReason">What happened?</Label>
            <Input
              id="failReason"
              placeholder="e.g. number not registered for mobile money"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFailing(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmFailed} disabled={busy}>
              Mark as failed
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
