import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, RotateCw } from 'lucide-react';
import { PAYMENT_STATUSES, type PaymentStatus } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, money, statusVariant } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Filter = 'all' | PaymentStatus;
const PENDING = new Set<string>(['initiated', 'pending']);

export function Payments() {
  const api = useApi();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['admin', 'payments', filter],
    queryFn: () => api.listPayments(filter === 'all' ? undefined : filter),
  });

  const rows = q.data ?? [];
  const pending = rows.filter((p) => PENDING.has(p.status)).length;

  async function reverify(id: string) {
    setBusyId(id);
    try {
      const res = await api.reconcilePayment(id);
      toast.success(res.settled ? `Confirmed with gateway — settled (${humanize(res.status)})` : `Gateway says: ${humanize(res.status)}`);
      await qc.invalidateQueries({ queryKey: ['admin', 'payments'] });
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Payments"
        description="Inbound charges (booking fees + escrow funding). Re-verify a charge stuck ‘pending’ after a missed or late webhook — it settles idempotently if the money was really taken."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
              className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="all">All</option>
              {PAYMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </select>
            <Button variant="outline" size="sm" disabled={q.isFetching} onClick={() => q.refetch()}>
              <RefreshCw className={cn('size-4', q.isFetching && 'animate-spin')} /> Refresh
            </Button>
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="In this view" value={rows.length || '—'} />
        <Stat label="Pending / initiated" value={q.data ? pending : '—'} hint="candidates to re-verify" />
        <Stat label="Filter" value={<span className="capitalize">{filter}</span>} />
      </div>

      {q.isLoading ? (
        <Loading label="Loading payments…" />
      ) : q.isError ? (
        <ErrorState>Couldn’t load payments.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>No payments in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Booking / contract</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((p) => {
                  const canReverify = PENDING.has(p.status);
                  return (
                    <TableRow key={p.id}>
                      <TableCell className="font-medium capitalize">{humanize(p.paymentType)}</TableCell>
                      <TableCell className="text-right">{money(p.amountMinor, p.currency)}</TableCell>
                      <TableCell>
                        <Badge variant={statusVariant(p.status)} className="capitalize">
                          {humanize(p.status)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <IdTag id={p.bookingId ?? p.contractId} />
                      </TableCell>
                      <TableCell className="text-muted-foreground">{dateTime(p.createdAt)}</TableCell>
                      <TableCell className="text-right">
                        {canReverify && (
                          <Button variant="outline" size="sm" disabled={busyId === p.id} onClick={() => reverify(p.id)}>
                            <RotateCw className={cn('size-4', busyId === p.id && 'animate-spin')} /> Re-verify
                          </Button>
                        )}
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
