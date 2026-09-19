import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, XCircle } from 'lucide-react';
import { SESSION_STATUSES, type SessionStatus } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, money, statusVariant } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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

type Filter = 'all' | SessionStatus;
// Only a not-yet-started session may be cancelled (backend rejects the rest).
const CANCELLABLE = new Set<string>(['scheduled', 'reminded']);

export function Sessions() {
  const api = useApi();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('scheduled');
  const [target, setTarget] = useState<{ id: string } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const q = useQuery({
    queryKey: ['admin', 'sessions', filter],
    queryFn: () => api.listSessions(filter === 'all' ? {} : { status: filter }),
  });

  const rows = q.data ?? [];
  const cancellable = rows.filter((s) => CANCELLABLE.has(s.status)).length;

  async function cancel() {
    if (!target) return;
    setBusy(true);
    try {
      await api.cancelSession(target.id, { reason: reason.trim() || undefined });
      toast.success('Session cancelled');
      await qc.invalidateQueries({ queryKey: ['admin', 'sessions'] });
      setTarget(null);
      setReason('');
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Sessions"
        description="Scheduled tutoring sessions. Cancel a not-yet-started session (scheduled or reminded) — delivered or settled sessions can’t be cancelled here."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
              className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="all">All</option>
              {SESSION_STATUSES.map((s) => (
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
        <Stat label="Cancellable" value={q.data ? cancellable : '—'} hint="scheduled or reminded" />
        <Stat label="Filter" value={<span className="capitalize">{humanize(filter)}</span>} />
      </div>

      {q.isLoading ? (
        <Loading label="Loading sessions…" />
      ) : q.isError ? (
        <ErrorState>Couldn’t load sessions.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>No sessions in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Scheduled</TableHead>
                  <TableHead>Session</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Mode</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Contract</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="text-muted-foreground">{dateTime(s.scheduledStart)}</TableCell>
                    <TableCell className="font-medium">
                      {s.subjectNames && s.subjectNames.length ? s.subjectNames.join(', ') : s.subjectName ?? '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(s.status)} className="capitalize">
                        {humanize(s.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="capitalize">{humanize(s.mode)}</TableCell>
                    <TableCell>
                      {/* SessionDto carries teacherName from enrich(); a raw UUID
                          is unreadable to the operator who has to act on the row. */}
                      {s.teacherName ?? <IdTag id={s.teacherId} />}
                    </TableCell>
                    <TableCell>
                      <IdTag id={s.contractId} />
                    </TableCell>
                    <TableCell className="text-right">{money(s.amountMinor, s.currency)}</TableCell>
                    <TableCell className="text-right">
                      {CANCELLABLE.has(s.status) && (
                        <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setTarget({ id: s.id })}>
                          <XCircle className="size-4" /> Cancel
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel session</DialogTitle>
            <DialogDescription>
              Cancels this scheduled session. No escrow moves — any funded escrow for it stays in the hold
              (recoverable via the contract’s escrow refund). This can’t be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reason">Reason (optional)</Label>
            <Input id="reason" placeholder="e.g. Duplicate / rescheduled offline" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={busy}>
              Keep session
            </Button>
            <Button variant="destructive" onClick={cancel} disabled={busy}>
              Cancel session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
