import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, RefreshCw, Undo2, XCircle } from 'lucide-react';
import { RESOLVABLE_STUCK_STATUSES, SESSION_STATUSES, type SessionStatus, type StuckSessionOutcome } from '@sua/shared';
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
// A lesson delivered but never written up. `closed` has one exit in the state
// machine and only the tutor can take it, so a removed tutor leaves it frozen
// with no route out at all — and its escrow reserved against it forever.
const STUCK = new Set<string>(RESOLVABLE_STUCK_STATUSES);

export function Sessions() {
  const api = useApi();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('scheduled');
  const [target, setTarget] = useState<{ id: string } | null>(null);
  const [reason, setReason] = useState('');
  const [stuck, setStuck] = useState<{ id: string; outcome: StuckSessionOutcome } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const q = useQuery({
    queryKey: ['admin', 'sessions', filter],
    queryFn: () => api.listSessions(filter === 'all' ? {} : { status: filter }),
  });

  const rows = q.data ?? [];
  const cancellable = rows.filter((s) => CANCELLABLE.has(s.status)).length;
  const frozen = rows.filter((s) => STUCK.has(s.status)).length;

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

  async function resolve() {
    if (!stuck) return;
    setBusy(true);
    try {
      await api.resolveStuckSession(stuck.id, { outcome: stuck.outcome, note: note.trim() });
      toast.success(
        stuck.outcome === 'settle'
          ? 'Confirmed as taught — it will settle after the dispute window'
          : 'Lesson cancelled and its escrow freed',
      );
      await qc.invalidateQueries({ queryKey: ['admin', 'sessions'] });
      setStuck(null);
      setNote('');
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
        description="Scheduled tutoring sessions. Cancel one that has not started, or decide a lesson that was delivered but never written up — those are frozen until someone rules on them, and their escrow with them."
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

      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="In this view" value={rows.length || '—'} />
        <Stat label="Cancellable" value={q.data ? cancellable : '—'} hint="scheduled or reminded" />
        <Stat label="Needs a decision" value={q.data ? frozen : '—'} hint="delivered, never written up" />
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
                      {STUCK.has(s.status) && (
                        <span className="inline-flex gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setStuck({ id: s.id, outcome: 'settle' })}>
                            <CheckCircle2 className="size-4" /> It was taught
                          </Button>
                          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setStuck({ id: s.id, outcome: 'refund' })}>
                            <Undo2 className="size-4" /> It didn’t happen
                          </Button>
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!stuck} onOpenChange={(o) => !o && setStuck(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {stuck?.outcome === 'settle' ? 'Confirm this lesson was taught' : 'Confirm this lesson did not happen'}
            </DialogTitle>
            <DialogDescription>
              {stuck?.outcome === 'settle'
                ? 'The check-in proves both sides were present; only the tutor’s write-up is missing. This stands in for it — the lesson moves to verified and settles normally after the dispute window, so the family keeps their chance to contest it.'
                : 'Cancels the lesson and frees the escrow held against it, which goes back to the family through the usual credit or refund. The tutor is not paid for it.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="note">What did you check? (required)</Label>
            <Input
              id="note"
              placeholder="e.g. Tutor removed; parent confirmed by phone that the lesson went ahead"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              This moves a family’s money. The note is the only record of why, and it is kept in the audit log.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStuck(null)} disabled={busy}>
              Leave it
            </Button>
            <Button
              variant={stuck?.outcome === 'settle' ? 'default' : 'destructive'}
              onClick={resolve}
              disabled={busy || note.trim().length < 10}
            >
              {stuck?.outcome === 'settle' ? 'It was taught' : 'It didn’t happen'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
