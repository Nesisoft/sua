import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  WELFARE_REPORT_OUTCOMES,
  WELFARE_REPORT_STATUSES,
  type WelfareReportOutcome,
  type WelfareReportStatus,
} from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, statusVariant } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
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
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Filter = 'all' | WelfareReportStatus;

/**
 * Concerns raised BY a tutor or parent ABOUT a child or household — the other
 * direction to Safeguarding, which is about tutors.
 *
 * The queue deliberately shows no narrative. It is opened one report at a time,
 * which is also the only call that decrypts the text.
 */
export function WelfareReports() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<WelfareReportOutcome>('supported');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const queue = useQuery({
    queryKey: ['admin', 'welfare-reports', filter],
    queryFn: () => api.listWelfareReports(filter === 'all' ? undefined : filter),
  });

  const detail = useQuery({
    queryKey: ['admin', 'welfare-report', openId],
    queryFn: () => api.getWelfareReport(openId as string),
    enabled: !!openId,
  });

  const rows = queue.data ?? [];
  const open = rows.filter((r) => r.status !== 'resolved').length;

  async function resolve() {
    if (!openId) return;
    setBusy(true);
    try {
      await api.resolveWelfareReport(openId, { outcome, note: note.trim() || undefined });
      toast.success('Report resolved');
      setOpenId(null);
      setNote('');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Welfare reports"
        description="Concerns raised by tutors and parents about a child or household. Review the same day. The family is not notified and nothing is auto-paused — acting on it is your call."
        actions={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">All</option>
            {WELFARE_REPORT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Stat label="In this view" value={rows.length || '—'} />
        <Stat label="Awaiting review" value={rows.length ? open : '—'} hint="Open · reviewing" />
      </div>

      {queue.isLoading ? (
        <Loading label="Loading welfare reports…" />
      ) : queue.isError ? (
        <ErrorState>Couldn’t load welfare reports.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>No reports in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reported</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Reporter</TableHead>
                  <TableHead>Child</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">{dateTime(r.createdAt)}</TableCell>
                    <TableCell className="capitalize">{humanize(r.category)}</TableCell>
                    <TableCell>{r.reporterName ?? <IdTag id={r.reporterId} />}</TableCell>
                    <TableCell>{r.wardName ?? '—'}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(r.status)}>{humanize(r.status)}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => setOpenId(r.id)}>
                        Open
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!openId} onOpenChange={(v) => !v && setOpenId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Welfare report</DialogTitle>
            <DialogDescription>
              Opening this report decrypts and logs access to what was reported. Treat it as
              confidential — do not repeat it to the family.
            </DialogDescription>
          </DialogHeader>

          {detail.isLoading ? (
            <Loading label="Decrypting…" />
          ) : detail.isError ? (
            <ErrorState>Couldn’t load this report.</ErrorState>
          ) : detail.data ? (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-muted/40 p-3 text-sm whitespace-pre-wrap">
                {detail.data.detail}
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <Label>Category</Label>
                  <p className="capitalize">{humanize(detail.data.category)}</p>
                </div>
                <div>
                  <Label>Reported</Label>
                  <p>{dateTime(detail.data.createdAt)}</p>
                </div>
              </div>
              {detail.data.status !== 'resolved' && (
                <div className="space-y-3 border-t border-border pt-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="outcome">Outcome</Label>
                    <select
                      id="outcome"
                      value={outcome}
                      onChange={(e) => setOutcome(e.target.value as WelfareReportOutcome)}
                      className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {WELFARE_REPORT_OUTCOMES.map((o) => (
                        <option key={o} value={o}>
                          {humanize(o)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="note">What you did</Label>
                    <textarea
                      id="note"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      rows={3}
                      className="w-full rounded-md border border-input bg-card p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      placeholder="Who you contacted, what was agreed, any external referral."
                    />
                  </div>
                </div>
              )}
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpenId(null)} disabled={busy}>
              Close
            </Button>
            {detail.data && detail.data.status !== 'resolved' && (
              <Button onClick={resolve} disabled={busy}>
                Resolve
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
