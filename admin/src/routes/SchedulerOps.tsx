import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Play, Loader2 } from 'lucide-react';
import type { SchedulerJob } from '@/api';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize } from '@/lib/format';
import { PageHeader } from '@/components/common';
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

interface JobDef {
  job: SchedulerJob;
  title: string;
  description: string;
  /** Money-moving or destructive jobs get a sterner confirm. */
  danger?: boolean;
}

const JOBS: JobDef[] = [
  { job: 'generate', title: 'Generate sessions', description: 'Materialise upcoming sessions from contract schedules over a rolling 28-day window (idempotent).' },
  { job: 'reminders', title: 'Send reminders', description: 'Queue reminder notifications for sessions starting soon.' },
  { job: 'timeouts', title: 'Sweep timeouts', description: 'Move past-window sessions to teacher-no-show / expired.', danger: true },
  { job: 'settle', title: 'Settle money', description: 'Verify sessions past the dispute window, then release escrow → teacher wallet + platform revenue for due sessions.', danger: true },
  { job: 'auto-payouts', title: 'Auto-payouts', description: 'Run threshold auto-withdrawals and retry in-flight payouts.', danger: true },
  { job: 'dispatch-notifications', title: 'Dispatch notifications', description: 'Drain queued notifications over FCM push, with Hubtel SMS fallback for critical templates.' },
  { job: 'progress', title: 'Progress summaries', description: 'Generate due monthly per-ward progress summaries and notify parents.' },
  { job: 'monitor', title: 'Monitor', description: 'Detect stuck open sessions and failed payouts, raising admin alerts.' },
  { job: 'retention', title: 'Retention purge', description: 'Scrub transient check-in GPS from settled sessions past the retention window.', danger: true },
];

interface RunState {
  result: Record<string, number>;
  at: string;
}

export function SchedulerOps() {
  const api = useApi();
  const qc = useQueryClient();
  const [running, setRunning] = useState<SchedulerJob | null>(null);
  const [pending, setPending] = useState<JobDef | null>(null);
  const [runs, setRuns] = useState<Record<string, RunState>>({});

  async function run(def: JobDef) {
    setRunning(def.job);
    setPending(null);
    try {
      const result = await api.runSchedulerJob(def.job);
      setRuns((r) => ({ ...r, [def.job]: { result, at: new Date().toISOString() } }));
      // Job effects ripple into other admin views — refresh them.
      await qc.invalidateQueries({ queryKey: ['admin'] });
      const counts = Object.entries(result)
        .map(([k, v]) => `${humanize(k)}: ${v}`)
        .join(', ');
      toast.success(`${def.title} ran${counts ? ` — ${counts}` : ''}`);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setRunning(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Scheduler & jobs"
        description="Run the background maintenance jobs on demand — the same logic the repeatable BullMQ jobs execute. Safe to re-run (idempotent)."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {JOBS.map((def) => {
          const last = runs[def.job];
          const busy = running === def.job;
          return (
            <Card key={def.job} className="flex flex-col">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  {def.title}
                  {def.danger && <Badge variant="warning">money/state</Badge>}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-3 pt-0">
                <p className="flex-1 text-sm text-muted-foreground">{def.description}</p>
                {last && (
                  <div className="rounded-md bg-muted p-2 text-xs">
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                      {Object.entries(last.result).map(([k, v]) => (
                        <span key={k}>
                          <span className="text-muted-foreground">{humanize(k)}</span>{' '}
                          <span className="font-semibold">{v}</span>
                        </span>
                      ))}
                      {Object.keys(last.result).length === 0 && <span className="text-muted-foreground">done</span>}
                    </div>
                    <div className="mt-1 text-muted-foreground">Ran {dateTime(last.at)}</div>
                  </div>
                )}
                <Button
                  variant={def.danger ? 'outline' : 'secondary'}
                  size="sm"
                  className="w-full"
                  disabled={!!running}
                  onClick={() => (def.danger ? setPending(def) : run(def))}
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                  {busy ? 'Running…' : 'Run now'}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Run “{pending?.title}” now?</DialogTitle>
            <DialogDescription>
              {pending?.description} This runs immediately against live data and may move money or change session
              state.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button onClick={() => pending && run(pending)}>Run job</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
