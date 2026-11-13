import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { SAFEGUARDING_OUTCOMES, type DirectoryUserDto, type SafeguardingOutcome } from '@sua/shared';
import { useApi, useAuth } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, severityVariant, statusVariant } from '@/lib/format';
import { IdTag, Loading, PageHeader } from '@/components/common';
import { UserName, UserPicker, personLabel } from '@/components/pickers';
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

export function SafeguardingDetail() {
  const { caseId = '' } = useParams();
  const api = useApi();
  const { session } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [assignee, setAssignee] = useState<DirectoryUserDto | null>(null);
  const [outcome, setOutcome] = useState<SafeguardingOutcome>('reinstated');
  const [note, setNote] = useState('');

  const key = ['admin', 'safeguarding-detail', caseId];
  const detailQ = useQuery({ queryKey: key, queryFn: () => api.getSafeguardingCase(caseId), enabled: !!caseId });

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ['admin', 'safeguarding'] });
      toast.success(done);
      setAssignOpen(false);
      setResolveOpen(false);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  function openAssign() {
    setAssignee(null);
    setAssignOpen(true);
  }

  function assignTo(userId: string, who: string) {
    return run(() => api.assignCase(caseId, { assignedTo: userId }), `Case assigned to ${who}`);
  }

  if (detailQ.isLoading || !detailQ.data) {
    return (
      <>
        <Button variant="ghost" size="sm" onClick={() => navigate('/safeguarding')}>
          <ArrowLeft className="size-4" /> Back to cases
        </Button>
        {detailQ.isError ? <p className="mt-4 text-sm text-destructive">Couldn’t load this case.</p> : <Loading />}
      </>
    );
  }
  const c = detailQ.data;
  const active = c.status !== 'resolved';

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={() => navigate('/safeguarding')}>
        <ArrowLeft className="size-4" /> Back to cases
      </Button>
      <PageHeader
        title="Safeguarding case"
        description={`Trigger: ${humanize(c.trigger)} · opened ${dateTime(c.createdAt)}`}
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={severityVariant(c.severity)} className="capitalize">
              {humanize(c.severity)}
            </Badge>
            <Badge variant={statusVariant(c.status)} className="capitalize">
              {humanize(c.status)}
            </Badge>
          </div>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Complaints ({c.complaints.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 pt-0">
              {c.complaints.length === 0 ? (
                <p className="text-sm text-muted-foreground">No complaints logged for this teacher.</p>
              ) : (
                c.complaints.map((cp) => (
                  <div key={cp.id} className="rounded-md border p-3 text-sm">
                    <div className="mb-1 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge variant={cp.isWelfare ? 'destructive' : 'secondary'} className="capitalize">
                          {humanize(cp.category)}
                        </Badge>
                        {cp.isWelfare && <span className="text-xs font-medium text-destructive">Welfare/safety</span>}
                      </div>
                      <span className="text-xs text-muted-foreground">{dateTime(cp.createdAt)}</span>
                    </div>
                    {cp.detail && <p className="text-muted-foreground">{cp.detail}</p>}
                    <div className="mt-1 text-xs text-muted-foreground">
                      Complainant: <IdTag id={cp.complainantId} />
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Case</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              <Row label="Teacher" value={<UserName id={c.teacherId} />} />
              <Row label="Trigger" value={<span className="capitalize">{humanize(c.trigger)}</span>} />
              <Row label="Severity" value={<span className="capitalize">{humanize(c.severity)}</span>} />
              <Row label="Assigned to" value={c.assignedTo ? <UserName id={c.assignedTo} /> : '—'} />
              {c.outcome && <Row label="Outcome" value={<span className="capitalize">{humanize(c.outcome)}</span>} />}
              {c.resolvedAt && <Row label="Resolved" value={dateTime(c.resolvedAt)} />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Actions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0">
              <Button variant="secondary" className="w-full" disabled={busy || !active} onClick={openAssign}>
                Assign investigator
              </Button>
              <Button className="w-full" disabled={busy || !active} onClick={() => setResolveOpen(true)}>
                Resolve case
              </Button>
              {!active && <p className="pt-1 text-xs text-muted-foreground">This case is already resolved.</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* assign dialog */}
      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign investigator</DialogTitle>
            <DialogDescription>
              Take it yourself, or find another admin by name or phone. Assigning moves an open case to
              “investigating”.
            </DialogDescription>
          </DialogHeader>
          {/* Staff only: a case must never be handed to a parent or a tutor, and
              a pasted id could be anyone's. */}
          <UserPicker
            label="Another admin"
            placeholder="Search admins by name or phone"
            roles={['admin', 'super_admin']}
            value={assignee}
            onChange={setAssignee}
            disabled={busy}
          />
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setAssignOpen(false)} disabled={busy}>
              Cancel
            </Button>
            {assignee ? (
              <Button disabled={busy} onClick={() => assignTo(assignee.id, personLabel(assignee))}>
                Assign to {personLabel(assignee)}
              </Button>
            ) : (
              <Button disabled={busy || !session?.userId} onClick={() => session && assignTo(session.userId, 'you')}>
                Assign to me
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* resolve dialog */}
      <Dialog open={resolveOpen} onOpenChange={setResolveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Resolve case</DialogTitle>
            <DialogDescription>
              <span className="font-medium">Reinstated</span> reactivates the teacher and restores frozen contracts (trial if still within the trial window, else active).{' '}
              <span className="font-medium">Suspended / legally referred</span> keeps the teacher suspended and cancels frozen contracts.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="outcome">Outcome</Label>
              <select
                id="outcome"
                value={outcome}
                onChange={(e) => setOutcome(e.target.value as SafeguardingOutcome)}
                className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {SAFEGUARDING_OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {humanize(o)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="note">Note</Label>
              <Input id="note" placeholder="Investigation summary / rationale" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResolveOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant={outcome === 'reinstated' ? 'default' : 'destructive'}
              disabled={busy}
              onClick={() => run(() => api.resolveCase(caseId, { outcome, note: note.trim() || undefined }), 'Case resolved')}
            >
              {outcome === 'reinstated' ? 'Reinstate teacher' : 'Resolve'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}
