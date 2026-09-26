import { useState } from 'react';
import type { TreasuryPositionDto } from '@sua/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, RefreshCw, RotateCcw, TriangleAlert } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, money } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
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
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function Reconciliation() {
  const api = useApi();
  const q = useQuery({ queryKey: ['admin', 'reconciliation'], queryFn: () => api.getReconciliation() });
  const treasuryQ = useQuery({ queryKey: ['admin', 'treasury'], queryFn: () => api.treasury() });

  const report = q.data;
  // Drifting accounts first, so any imbalance is impossible to miss.
  const accounts = [...(report?.accounts ?? [])].sort((a, b) => Math.abs(b.driftMinor) - Math.abs(a.driftMinor));
  const drifting = accounts.filter((a) => a.driftMinor !== 0).length;

  // Escrow refund tool (money-ops corrective action).
  const [contractId, setContractId] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [lastRefund, setLastRefund] = useState<{ contractId: string; refundedMinor: number } | null>(null);

  async function refund() {
    setRefunding(true);
    try {
      const res = await api.escrowRefund(contractId.trim());
      setLastRefund({ contractId: contractId.trim(), refundedMinor: res.refundedMinor });
      setConfirmOpen(false);
      setContractId('');
      await q.refetch();
      toast.success(`Refunded ${money(res.refundedMinor)} to refund clearing`);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setRefunding(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Reconciliation"
        description="What the gateway is really holding, and every ledger account's denormalised balance vs. the sum of its entries. Drift must be zero — the double-entry books always balance."
        actions={
          <Button variant="outline" size="sm" disabled={q.isFetching} onClick={() => q.refetch()}>
            <RefreshCw className={cn('size-4', q.isFetching && 'animate-spin')} /> Re-check
          </Button>
        }
      />

      <TreasuryCard q={treasuryQ} />

      {report && (
        <div className={cn('mb-6 flex items-center gap-3 rounded-lg border p-4', report.ok ? 'border-success/30 bg-success/10' : 'border-destructive/30 bg-destructive/10')}>
          {report.ok ? <CheckCircle2 className="size-5 text-success" /> : <TriangleAlert className="size-5 text-destructive" />}
          <div>
            <div className={cn('font-display font-semibold', report.ok ? 'text-success' : 'text-destructive')}>
              {report.ok ? 'Ledger balances — zero drift' : `Drift detected in ${drifting} account${drifting === 1 ? '' : 's'}`}
            </div>
            <div className="text-xs text-muted-foreground">Checked {dateTime(report.checkedAt)}</div>
          </div>
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Accounts" value={accounts.length || '—'} />
        <Stat label="Drifting" value={report ? drifting : '—'} hint="driftMinor ≠ 0" />
        <Stat label="Integrity" value={report ? (report.ok ? 'OK' : 'FAIL') : '—'} />
      </div>

      {q.isLoading ? (
        <Loading label="Reconciling the ledger…" />
      ) : q.isError ? (
        <ErrorState>Couldn’t run reconciliation.</ErrorState>
      ) : accounts.length === 0 ? (
        <EmptyState>No ledger accounts yet.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Currency</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead className="text-right">Computed</TableHead>
                  <TableHead className="text-right">Drift</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((a) => {
                  const drift = a.driftMinor !== 0;
                  return (
                    <TableRow key={a.accountId} className={cn(drift && 'bg-destructive/5')}>
                      <TableCell className="font-medium capitalize">{humanize(a.accountType)}</TableCell>
                      <TableCell>{a.ownerId ? <IdTag id={a.ownerId} /> : <span className="text-muted-foreground">system</span>}</TableCell>
                      <TableCell>{a.currency}</TableCell>
                      <TableCell className="text-right">{money(a.balanceMinor, a.currency)}</TableCell>
                      <TableCell className="text-right">{money(a.computedMinor, a.currency)}</TableCell>
                      <TableCell className={cn('text-right font-medium', drift ? 'text-destructive' : 'text-muted-foreground')}>
                        {money(a.driftMinor, a.currency)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Escrow refund</h2>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Refund remaining escrow for a contract</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 pt-0">
          <p className="text-sm text-muted-foreground">
            Releases a contract’s un-released escrow back to <span className="font-medium text-foreground">refund
            clearing</span> (e.g. after a cancellation). The MoMo reversal to the parent is a separate manual ops step.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 space-y-1.5" style={{ minWidth: 280 }}>
              <Label htmlFor="refundContractId">Contract id (UUID)</Label>
              <Input
                id="refundContractId"
                value={contractId}
                onChange={(e) => setContractId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
              />
            </div>
            <Button variant="outline" disabled={refunding || !contractId.trim()} onClick={() => setConfirmOpen(true)}>
              <RotateCcw className="size-4" /> Refund escrow
            </Button>
          </div>
          {lastRefund && (
            <div className="rounded-md bg-muted p-3 text-xs">
              Refunded <span className="font-semibold">{money(lastRefund.refundedMinor)}</span> for contract{' '}
              <IdTag id={lastRefund.contractId} /> <Badge variant="secondary" className="ml-1">refund_clearing</Badge>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={(o) => !o && setConfirmOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refund remaining escrow?</DialogTitle>
            <DialogDescription>
              This posts a ledger refund (escrow holding → refund clearing) for contract{' '}
              <span className="font-mono text-xs">{contractId.trim()}</span>. The parent MoMo reversal remains a manual
              step.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={refunding}>
              Cancel
            </Button>
            <Button disabled={refunding} onClick={refund}>
              {refunding ? 'Refunding…' : 'Refund escrow'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}


/**
 * Sua's cash at the payment gateway.
 *
 * Reconciliation below only ever compares the books to themselves, so it reads
 * `ok` whether or not the money exists. This is the half that was missing:
 * payouts are gateway transfers drawn from this balance, so it is the ceiling on
 * everything the platform can pay out.
 */
function TreasuryCard({ q }: { q: { data?: TreasuryPositionDto; isLoading: boolean; isError: boolean } }) {
  const t = q.data;
  // Branch on the LOAD STATE, never on absent data: "we could not read it" and
  // "there is no money" need opposite responses, and showing the second when the
  // first is true is how an operator is told the platform is broke by a timeout.
  if (q.isLoading) return <Card className="mb-6"><CardContent className="py-6"><Loading label="Reading the gateway balance…" /></CardContent></Card>;
  if (q.isError || !t) {
    return (
      <Card className="mb-6">
        <CardContent className="py-6">
          <ErrorState>Couldn’t load the treasury position.</ErrorState>
        </CardContent>
      </Card>
    );
  }
  const unread = t.balanceMinor === null;
  const short = !unread && t.balanceMinor! < t.withdrawableNowMinor;
  return (
    <Card className={cn('mb-6', short && 'border-destructive')}>
      <CardHeader className="flex-row items-center gap-2 space-y-0">
        {short ? <TriangleAlert className="h-4 w-4 text-destructive" /> : null}
        <CardTitle className={cn('text-base', short && 'text-destructive')}>
          Money at the gateway
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {unread ? (
          <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium">The gateway balance could not be read.</p>
            <p className="mt-1 text-muted-foreground">
              This is <strong>not</strong> the same as a zero balance — withdrawals are still being sent
              normally. {t.readError ? <>The gateway said: <code>{t.readError}</code></> : 'No credential is configured for this environment.'}
            </p>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-4">
          <Stat
            label="Gateway holds"
            value={unread ? '—' : money(t.balanceMinor!)}
            hint={unread ? 'Could not read' : `Read ${dateTime(t.readAt)}`}
          />
          <Stat
            label="Tutors could withdraw"
            value={money(t.withdrawableNowMinor)}
            // Never claim "Covered" from a balance we could not read — that is a
            // statement about money, made from absent data.
            hint={unread ? 'Cover unknown' : short ? 'More than the balance covers' : 'Covered'}
          />
          <Stat label="Books say" value={money(t.expectedMinor)} hint="Everything Sua is holding" />
          <Stat
            label="Unexplained"
            value={t.driftMinor === null ? '—' : money(t.driftMinor)}
            hint={t.driftMinor === null ? 'Needs a balance' : 'Balance − books'}
          />
        </div>
        {short ? (
          <p className="text-sm text-destructive">
            The balance is below what tutors could withdraw today. Withdrawals are <strong>held, not
            failed</strong> — nobody is told their payout failed and no attempts are spent — but they will
            not go out until the balance is topped up.
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Of the books’ {money(t.expectedMinor)}: {money(t.escrowHeldMinor)} escrow held for families,{' '}
          {money(t.withdrawableNowMinor)} in tutors’ wallets, {money(t.refundsOwedMinor)} owed back as
          refunds, {money(t.platformRevenueMinor)} Sua’s own. An unexplained difference usually means the
          balance was swept to a bank account, or a charge the webhook never recorded.
        </p>
      </CardContent>
    </Card>
  );
}
