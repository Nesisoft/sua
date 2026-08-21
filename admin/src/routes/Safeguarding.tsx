import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import {
  CONDUCT_COMPLAINT_CATEGORIES,
  SAFEGUARDING_STATUSES,
  WELFARE_COMPLAINT_CATEGORIES,
  type ConductComplaintCategory,
  type SafeguardingStatus,
} from '@sua/shared';
import { messageOf } from '@/lib/errors';
import { useApi } from '@/lib/auth';
import { dateTime, humanize, severityVariant, statusVariant } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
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

const isWelfare = (c: ConductComplaintCategory) =>
  (WELFARE_COMPLAINT_CATEGORIES as readonly string[]).includes(c);

type Filter = 'all' | SafeguardingStatus;

export function Safeguarding() {
  const api = useApi();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const queryClient = useQueryClient();
  const [logOpen, setLogOpen] = useState(false);
  const [teacherId, setTeacherId] = useState('');
  const [category, setCategory] = useState<ConductComplaintCategory>('conduct');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);

  async function fileConcern() {
    setBusy(true);
    try {
      await api.fileComplaint({ teacherId: teacherId.trim(), category, detail: detail.trim() || undefined });
      toast.success(
        isWelfare(category)
          ? 'Concern logged — the tutor is suspended and their sessions are paused.'
          : 'Concern logged against the tutor.',
      );
      setLogOpen(false);
      setTeacherId('');
      setDetail('');
      setCategory('conduct');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const queue = useQuery({
    queryKey: ['admin', 'safeguarding', filter],
    queryFn: () => api.listSafeguardingCases(filter === 'all' ? undefined : filter),
  });

  const rows = queue.data ?? [];
  const open = rows.filter((c) => c.status !== 'resolved').length;
  const escalations = rows.filter((c) => c.severity === 'senior_escalation').length;

  return (
    <>
      <PageHeader
        title="Safeguarding"
        description="Child-safety cases — welfare escalations and conduct-complaint auto-pauses. Assign, investigate, resolve."
        actions={
          <div className="flex items-center gap-2">
          <Button onClick={() => setLogOpen(true)}>Log a concern</Button>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">All</option>
            {SAFEGUARDING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="In this view" value={rows.length || '—'} />
        <Stat label="Open cases" value={rows.length ? open : '—'} hint="Open · investigating" />
        <Stat label="Senior escalations" value={rows.length ? escalations : '—'} hint="Welfare/safety" />
      </div>

      {queue.isLoading ? (
        <Loading label="Loading safeguarding cases…" />
      ) : queue.isError ? (
        <ErrorState>Couldn’t load safeguarding cases.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>No cases in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Assigned</TableHead>
                  <TableHead>Opened</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/safeguarding/${c.id}`)}>
                    <TableCell>
                      <IdTag id={c.teacherId} />
                    </TableCell>
                    <TableCell className="capitalize">{humanize(c.trigger)}</TableCell>
                    <TableCell>
                      <Badge variant={severityVariant(c.severity)} className="capitalize">
                        {humanize(c.severity)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(c.status)} className="capitalize">
                        {humanize(c.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>{c.assignedTo ? <IdTag id={c.assignedTo} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-muted-foreground">{dateTime(c.createdAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm">
                        Open <ChevronRight className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Log a concern — the only mechanism that suspends a tutor. */}
      <Dialog open={logOpen} onOpenChange={setLogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log a concern about a tutor</DialogTitle>
            <DialogDescription>
              Use this for a concern reported to you directly — by phone, in person or from a
              school. <span className="font-medium">Welfare</span> and{' '}
              <span className="font-medium">safety</span> suspend the tutor immediately, pause every
              upcoming session and notify the affected families.{' '}
              <span className="font-medium">Conduct</span> and{' '}
              <span className="font-medium">inappropriate</span> count toward the
              three-in-thirty-days auto-pause.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="teacher">Tutor user id</Label>
              <Input
                id="teacher"
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
                placeholder="teacher UUID"
              />
              <p className="text-xs text-muted-foreground">
                Copy it from the tutor’s row in Verifications or an existing case.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="category">Category</Label>
              <select
                id="category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ConductComplaintCategory)}
                className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {CONDUCT_COMPLAINT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {humanize(c)}
                    {isWelfare(c) ? ' — suspends immediately' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="detail">What was reported</Label>
              <textarea
                id="detail"
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
                rows={4}
                className="w-full rounded-md border border-input bg-card p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="Record what you were told, who reported it and when. This becomes case evidence."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLogOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant={isWelfare(category) ? 'destructive' : 'default'}
              disabled={busy || !teacherId.trim()}
              onClick={fileConcern}
            >
              {isWelfare(category) ? 'Log & suspend tutor' : 'Log concern'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}