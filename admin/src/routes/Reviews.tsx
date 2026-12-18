import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  REVIEW_REPORT_REASON_LABELS,
  type AdminReviewDto,
  type AdminReviewFilter,
  type ReviewModerationAction,
} from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime } from '@/lib/format';
import { EmptyState, ErrorState, Loading, PageHeader, Stat } from '@/components/common';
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

const MIN_REASON = 10;

const FILTERS: Array<{ value: AdminReviewFilter; label: string }> = [
  { value: 'reported', label: 'Reported, waiting for a decision' },
  { value: 'hidden', label: 'Taken down' },
  { value: 'all', label: 'All recent reviews' },
];

const ACTION_COPY: Record<ReviewModerationAction, { title: string; button: string; effect: string }> = {
  keep: {
    title: 'Keep this review up',
    button: 'Keep it up',
    effect:
      'The review stays on the tutor’s profile. Everyone who reported it is told Sua looked at it and it stays up.',
  },
  hide: {
    title: 'Take this review down',
    button: 'Take it down',
    effect:
      'The review comes off the tutor’s profile and their rating is worked out again without it. The parent who wrote it is told it was taken down for breaking the rules for reviews, and everyone who reported it is told it was taken down.',
  },
  unhide: {
    title: 'Put this review back up',
    button: 'Put it back',
    effect:
      'The review shows on the tutor’s profile again and counts towards their rating. The parent who wrote it is told.',
  },
};

const DECISION_WORD: Record<ReviewModerationAction, string> = {
  keep: 'Kept up',
  hide: 'Taken down',
  unhide: 'Put back',
};

function stars(n: number): string {
  return '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
}

/**
 * Reviews parents have written about tutors (Apple guideline 1.2).
 *
 * A report never takes a review down by itself — the tutor is the subject of
 * every review, so that would let them remove every critical one. Someone here
 * decides. Terms §10 is the rule: a review "must be honest and about the
 * teaching", and Sua "may remove a review that is abusive, defamatory, or
 * contains personal information".
 */
export function Reviews() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<AdminReviewFilter>('reported');
  const [deciding, setDeciding] = useState<{ review: AdminReviewDto; action: ReviewModerationAction } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const list = useQuery({
    queryKey: ['admin', 'reviews', filter],
    queryFn: () => api.listReviews(filter),
  });
  const rows = list.data ?? [];
  const reports = rows.reduce((n, r) => n + r.openReports.length, 0);

  function start(review: AdminReviewDto, action: ReviewModerationAction) {
    setReason('');
    setDeciding({ review, action });
  }

  async function decide() {
    if (!deciding) return;
    setBusy(true);
    try {
      await api.moderateReview(deciding.review.id, deciding.action, reason.trim());
      toast.success(`${DECISION_WORD[deciding.action]} — the people involved have been told`);
      setDeciding(null);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const copy = deciding ? ACTION_COPY[deciding.action] : null;

  return (
    <>
      <PageHeader
        title="Reviews"
        description="What parents have written about tutors. A report does not take a review down: you decide. The rule is Terms §10 — honest and about the teaching; abusive, defamatory or personal reviews can come down."
        actions={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as AdminReviewFilter)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Stat label="Reviews in this view" value={rows.length || '—'} />
        <Stat
          label="Reports waiting"
          value={rows.length ? reports : '—'}
          hint="Apple expects reported content to be looked at promptly."
        />
      </div>

      {list.isLoading ? (
        <Loading label="Loading reviews…" />
      ) : list.isError ? (
        <ErrorState>Couldn’t load reviews.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>
          {filter === 'reported' ? 'No reported reviews are waiting for a decision.' : 'No reviews in this view.'}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {rows.map((r) => (
            <Card key={r.id}>
              <CardContent className="space-y-3 pt-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-medium">
                      About {r.teacherName ?? 'a tutor'} <span className="text-muted-foreground">by</span>{' '}
                      {r.parentName ?? 'a parent'}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      <span aria-label={`${r.rating} out of 5`} className="text-amber-600">
                        {stars(r.rating)}
                      </span>{' '}
                      · written {dateTime(r.createdAt)}
                    </p>
                  </div>
                  <Badge variant={r.isPublished ? 'success' : 'destructive'}>
                    {r.isPublished ? 'Showing' : 'Taken down'}
                  </Badge>
                </div>

                <blockquote className="rounded-md border border-border bg-muted/40 p-3 text-sm whitespace-pre-wrap">
                  {r.comment ?? <span className="text-muted-foreground">No written comment — stars only.</span>}
                </blockquote>

                {r.openReports.length > 0 && (
                  <div className="space-y-1.5">
                    <Label>Reports waiting</Label>
                    <ul className="space-y-1 text-sm">
                      {r.openReports.map((o) => (
                        <li key={`${o.reporterId}-${o.reportedAt}`}>
                          <span className="font-medium">{REVIEW_REPORT_REASON_LABELS[o.reason]}</span> —{' '}
                          {o.reporterName ?? 'someone'}
                          {o.reporterRole === 'teacher'
                            ? ' (the tutor)'
                            : o.reporterRole === 'parent'
                              ? ' (a parent)'
                              : ''}
                          , {dateTime(o.reportedAt)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {r.lastDecision && (
                  <p className="text-xs text-muted-foreground">
                    Last decision: {DECISION_WORD[r.lastDecision.action]} by {r.lastDecision.byName ?? 'an admin'},{' '}
                    {dateTime(r.lastDecision.at)}
                    {r.lastDecision.reason ? ` — “${r.lastDecision.reason}”` : ''}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  {r.isPublished && r.openReports.length > 0 && (
                    <Button size="sm" variant="outline" onClick={() => start(r, 'keep')}>
                      Keep it up
                    </Button>
                  )}
                  {r.isPublished ? (
                    <Button size="sm" variant="destructive" onClick={() => start(r, 'hide')}>
                      Take it down
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => start(r, 'unhide')}>
                      Put it back
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!deciding} onOpenChange={(v) => !v && setDeciding(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy?.title}</DialogTitle>
            <DialogDescription>{copy?.effect}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="review-reason">Why (kept in the audit log, not sent to anyone)</Label>
            <textarea
              id="review-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-input bg-card p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="For example: names the tutor's family member and their phone number."
            />
            {reason.trim().length > 0 && reason.trim().length < MIN_REASON && (
              <p className="text-xs text-destructive">At least {MIN_REASON} characters.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeciding(null)}>
              Cancel
            </Button>
            <Button
              variant={deciding?.action === 'hide' ? 'destructive' : 'default'}
              disabled={busy || reason.trim().length < MIN_REASON}
              onClick={decide}
            >
              {copy?.button}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
