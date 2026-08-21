import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, money } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function Payouts() {
  const api = useApi();
  const qc = useQueryClient();
  const [retrying, setRetrying] = useState<string | null>(null);

  const key = ['admin', 'payouts', 'failed'];
  const q = useQuery({ queryKey: key, queryFn: () => api.listFailedPayouts() });

  const rows = q.data ?? [];
  const stuck = rows.reduce((sum, p) => sum + p.amountMinor, 0);

  async function retry(id: string) {
    setRetrying(id);
    try {
      const result = await api.retryPayout(id);
      await qc.invalidateQueries({ queryKey: key });
      toast.success(result.status === 'paid' ? 'Payout cleared' : `Retry queued (${humanize(result.status)})`);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setRetrying(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Payouts"
        description="Payouts that need a human: failed transfers, and transfers still in flight at the gateway hours after they were requested. Both mean a teacher has not been paid. Retry checks with the gateway first, so it never sends the same withdrawal twice."
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Needs attention" value={rows.length || '—'} />
        <Stat label="Amount stuck" value={rows.length ? money(stuck) : '—'} hint="Owed but not received" />
        <Stat
          label="Still in flight"
          value={rows.filter((r) => r.status === 'processing').length || '—'}
          hint="Accepted by the gateway, unresolved"
        />
      </div>

      {q.isLoading ? (
        <Loading label="Loading the payout queue…" />
      ) : q.isError ? (
        <ErrorState>Couldn’t load the payout fallback queue.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>Nothing needs attention — every payout has settled.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>MoMo</TableHead>
                  <TableHead className="text-center">Attempts</TableHead>
                  <TableHead>Last error</TableHead>
                  <TableHead>Requested</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <IdTag id={p.teacherId} />
                      {p.isAuto && <Badge variant="secondary" className="ml-2">auto</Badge>}
                    </TableCell>
                    <TableCell className="text-right font-medium">{money(p.amountMinor, p.currency)}</TableCell>
                    <TableCell>
                      <div>{p.momoNumber}</div>
                      <div className="text-xs text-muted-foreground capitalize">{humanize(p.channel)}</div>
                    </TableCell>
                    <TableCell className="text-center">{p.attemptCount}</TableCell>
                    <TableCell className="max-w-[18rem] truncate text-destructive" title={p.lastError ?? ''}>
                      {p.lastError ?? '—'}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{dateTime(p.requestedAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" disabled={retrying === p.id} onClick={() => retry(p.id)}>
                        <RotateCw className="size-4" /> {retrying === p.id ? 'Retrying…' : 'Retry'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}
