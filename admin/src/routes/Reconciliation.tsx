import { useState } from 'react';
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
        description="Every ledger account's denormalised balance vs. the sum of its entries. Drift must be zero — the double-entry books always balance."
        actions={
          <Button variant="outline" size="sm" disabled={q.isFetching} onClick={() => q.refetch()}>
            <RefreshCw className={cn('size-4', q.isFetching && 'animate-spin')} /> Re-check
          </Button>
        }
      />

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
