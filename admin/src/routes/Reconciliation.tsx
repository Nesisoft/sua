import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, RefreshCw, TriangleAlert } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { dateTime, humanize, money } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function Reconciliation() {
  const api = useApi();
  const q = useQuery({ queryKey: ['admin', 'reconciliation'], queryFn: () => api.getReconciliation() });

  const report = q.data;
  // Drifting accounts first, so any imbalance is impossible to miss.
  const accounts = [...(report?.accounts ?? [])].sort((a, b) => Math.abs(b.driftMinor) - Math.abs(a.driftMinor));
  const drifting = accounts.filter((a) => a.driftMinor !== 0).length;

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
    </>
  );
}
