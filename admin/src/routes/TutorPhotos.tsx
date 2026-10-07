import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, statusVariant } from '@/lib/format';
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

const MIN_NOTE = 5;

/**
 * Tutor profile photos waiting on a human.
 *
 * Nothing here is visible to any family yet — that is the point of the queue.
 * The two cases a reviewer must be able to tell apart are a tutor's FIRST
 * photo and a REPLACEMENT: declining a replacement leaves a working photo up,
 * declining a first photo leaves them with initials. The card shows both
 * images side by side so that is obvious without clicking into anything.
 */
export function TutorPhotos() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const queue = useQuery({
    queryKey: ['admin', 'teacher-photos'],
    queryFn: () => api.listTeacherPhotos(),
  });

  const rows = queue.data ?? [];
  const replacements = rows.filter((r) => r.hasLivePhoto).length;
  const rejecting = rows.find((r) => r.teacherId === rejectId) ?? null;

  async function approve(teacherId: string) {
    setBusy(true);
    try {
      await api.approveTeacherPhoto(teacherId);
      toast.success('Photo approved — families can see it now');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!rejectId) return;
    setBusy(true);
    try {
      await api.rejectTeacherPhoto(rejectId, note.trim());
      toast.success('Photo declined — the tutor has been told why');
      setRejectId(null);
      setNote('');
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tutor photos"
        description="Every photo is checked here before any family sees it. Nothing in this queue is public yet."
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Stat label="Waiting for review" value={String(rows.length)} />
        <Stat
          label="Replacing a live photo"
          value={String(replacements)}
          hint="Declining one of these leaves the tutor's current photo up."
        />
      </div>

      {queue.isLoading ? <Loading /> : null}
      {queue.isError ? <ErrorState>Could not load the photo queue.</ErrorState> : null}
      {!queue.isLoading && !queue.isError && rows.length === 0 ? (
        <EmptyState>No tutor photos need review right now.</EmptyState>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {rows.map((row) => (
          <Card key={row.teacherId}>
            <CardContent className="space-y-4 pt-6">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-medium">{row.fullName ?? 'Unnamed tutor'}</p>
                  <p className="text-sm text-muted-foreground">{row.phoneE164 ?? '—'}</p>
                  <IdTag id={row.teacherId} />
                </div>
                <Badge variant={statusVariant(row.verificationStatus)}>
                  {row.verificationStatus.replace(/_/g, ' ')}
                </Badge>
              </div>

              <div className="flex items-end gap-6">
                <figure className="space-y-1.5">
                  <figcaption className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Waiting
                  </figcaption>
                  {row.pendingPhotoUrl ? (
                    <img
                      src={row.pendingPhotoUrl}
                      alt={`Photo submitted by ${row.fullName ?? 'this tutor'}`}
                      className="h-32 w-32 rounded-lg border object-cover"
                    />
                  ) : (
                    <div className="flex h-32 w-32 items-center justify-center rounded-lg border text-xs text-muted-foreground">
                      Unavailable
                    </div>
                  )}
                </figure>

                {row.hasLivePhoto ? (
                  <figure className="space-y-1.5">
                    <figcaption className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Live now
                    </figcaption>
                    {row.livePhotoUrl ? (
                      <img
                        src={row.livePhotoUrl}
                        alt={`Photo families currently see for ${row.fullName ?? 'this tutor'}`}
                        className="h-20 w-20 rounded-lg border object-cover opacity-80"
                      />
                    ) : null}
                  </figure>
                ) : null}
              </div>

              <p className="text-xs text-muted-foreground">
                {row.hasLivePhoto
                  ? 'Replacing a photo families can already see. Declining keeps the current one.'
                  : 'This tutor has no photo yet. Declining leaves them showing initials.'}
                {row.pendingSince ? ` · Sent ${dateTime(row.pendingSince)}` : ''}
              </p>

              <div className="flex gap-2">
                <Button disabled={busy} onClick={() => void approve(row.teacherId)}>
                  Approve
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setRejectId(row.teacherId)}>
                  Decline
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog
        open={!!rejectId}
        onOpenChange={(open) => {
          if (!open) {
            setRejectId(null);
            setNote('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Decline this photo</DialogTitle>
            <DialogDescription>
              {rejecting?.hasLivePhoto
                ? 'The photo families currently see stays exactly as it is. The tutor is told why this one could not be used.'
                : 'The tutor keeps showing their initials to families, and is told why this photo could not be used.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="photo-note">Why it cannot be used</Label>
            <textarea
              id="photo-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-input bg-card p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="e.g. The face is not clearly visible — please send a photo taken in good light."
            />
            <p className="text-xs text-muted-foreground">
              The tutor reads this word for word, so say what would fix it.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectId(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || note.trim().length < MIN_NOTE}
              onClick={() => void reject()}
            >
              Decline photo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
