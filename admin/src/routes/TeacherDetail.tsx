import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, ExternalLink, X } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { humanize, money, verifVariant } from '@/lib/format';
import { Loading, PageHeader } from '@/components/common';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { BadgeType } from '@sua/shared';

/** `humanize` only strips underscores, which reads as "the school verified badge". */
const BADGE_LABEL: Record<BadgeType, string> = {
  verified: 'Verified',
  school_verified: 'School verified',
  community_referred: 'Community referred',
  ges_licensed: 'GES licensed',
};

/**
 * The two badges an admin awards by hand. `verified` is granted automatically on
 * approval and `ges_licensed` when a GES licence is accepted, so offering them
 * here would let an operator fake a check the system is supposed to perform.
 * Both are still *revocable* — an automatic grant can rest on a document that
 * later turns out to be forged.
 */
const MANUAL_BADGES: { badge: BadgeType; hint: string }[] = [
  {
    badge: 'school_verified',
    hint: 'A school has confirmed this tutor teaches, or taught, there.',
  },
  {
    badge: 'community_referred',
    hint: 'Vouched for by a community figure Sua has spoken to.',
  },
];

export function TeacherDetail() {
  const { teacherId = '' } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [grant, setGrant] = useState<BadgeType | null>(null);
  const [grantDetail, setGrantDetail] = useState('');
  const [revoke, setRevoke] = useState<BadgeType | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const key = ['admin', 'verification-detail', teacherId];
  const detailQ = useQuery({ queryKey: key, queryFn: () => api.getDetail(teacherId), enabled: !!teacherId });

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ['admin', 'verifications'] });
      if (done) toast.success(done);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (detailQ.isLoading || !detailQ.data) {
    return (
      <>
        <Button variant="ghost" size="sm" onClick={() => navigate('/verifications')}>
          <ArrowLeft className="size-4" /> Back to queue
        </Button>
        <Loading />
      </>
    );
  }
  const d = detailQ.data;
  const status = d.verificationStatus;
  const canClaim = status === 'documents_submitted';
  const canDecide = status === 'under_review';
  // A rejection locks the tutor out of earning for 30 days and there was no
  // route back — a reviewer mistake could only be undone in the database.
  const canReopen = status === 'rejected';

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={() => navigate('/verifications')}>
        <ArrowLeft className="size-4" /> Back to queue
      </Button>
      <PageHeader
        title={d.fullName ?? 'Unnamed teacher'}
        description={`${humanize(d.capability)} · ${d.languages.join(', ') || 'no languages'} · ${d.yearsExperience ?? 0} yrs · ${d.serviceGeohash5 ?? '—'} (${d.serviceRadiusKm}km)`}
        actions={<Badge variant={verifVariant(status)} className="capitalize">{humanize(status)}</Badge>}
      />

      {/*
        The photo families see, and anything waiting on review. Decided in the
        Tutor photos queue — shown here because a reviewer looking at this tutor
        should not have to go elsewhere to find out they have one waiting.
      */}
      {(d.photoUrl || d.photoReview.status === 'pending') && (
        <div className="mb-5 flex items-end gap-5">
          {d.photoUrl ? (
            <figure className="space-y-1.5">
              <figcaption className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Live now
              </figcaption>
              <img
                src={d.photoUrl}
                alt={`Photo families see for ${d.fullName ?? 'this tutor'}`}
                className="size-24 rounded-lg border object-cover"
              />
            </figure>
          ) : null}
          {d.photoReview.status === 'pending' && d.photoReview.pendingPhotoUrl ? (
            <figure className="space-y-1.5">
              <figcaption className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Waiting for review
              </figcaption>
              <img
                src={d.photoReview.pendingPhotoUrl}
                alt={`Photo awaiting review for ${d.fullName ?? 'this tutor'}`}
                className="size-24 rounded-lg border object-cover"
              />
            </figure>
          ) : null}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {/* documents */}
          <Card>
            <CardHeader><CardTitle>Documents</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {d.documents.length === 0 ? (
                <p className="text-sm text-muted-foreground">No documents.</p>
              ) : (
                <Table>
                  <TableBody>
                    {d.documents.map((doc) => (
                      <TableRow key={doc.id}>
                        <TableCell className="font-medium capitalize">{humanize(doc.docType)}</TableCell>
                        <TableCell>
                          <Badge variant={doc.status === 'accepted' ? 'success' : doc.status === 'rejected' ? 'destructive' : 'warning'} className="capitalize">
                            {doc.status}
                          </Badge>
                          {doc.reviewNote && <div className="mt-1 text-xs text-muted-foreground">{doc.reviewNote}</div>}
                        </TableCell>
                        <TableCell>
                          {doc.downloadUrl && (
                            <a href={doc.downloadUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                              View <ExternalLink className="size-3" />
                            </a>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => api.reviewDocument(teacherId, doc.id, { status: 'accepted' }), 'Document accepted')}>
                              Accept
                            </Button>
                            <Button variant="ghost" size="sm" className="text-destructive" disabled={busy} onClick={() => {
                              const note = window.prompt('Reason for rejecting this document?') ?? undefined;
                              void run(() => api.reviewDocument(teacherId, doc.id, { status: 'rejected', note }), 'Document rejected');
                            }}>
                              Reject
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* references */}
          <Card>
            <CardHeader><CardTitle>References</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {d.references.length === 0 ? (
                <p className="text-sm text-muted-foreground">No references.</p>
              ) : (
                <Table>
                  <TableBody>
                    {d.references.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>
                          <div className="font-medium">{r.refName}</div>
                          <div className="text-xs text-muted-foreground">{r.relationship} · {r.refPhone}</div>
                        </TableCell>
                        <TableCell className="text-right">
                          {r.contactedAt ? (
                            <span className="text-xs text-muted-foreground">Contacted {new Date(r.contactedAt).toLocaleDateString()} · {r.outcome}</span>
                          ) : (
                            <Button variant="outline" size="sm" disabled={busy} onClick={() => {
                              const outcome = window.prompt('Outcome of the reference call?');
                              if (outcome) void run(() => api.logReferenceContact(teacherId, r.id, { outcome }), 'Contact logged');
                            }}>
                              Log contact
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* levels & rates (per-session model) */}
          <Card>
            <CardHeader><CardTitle>Levels &amp; rates</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {d.levels.length === 0 ? (
                <p className="text-sm text-muted-foreground">No levels priced.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {d.levels.map((l) => (
                    <li key={l.levelId} className="flex justify-between">
                      <span>{l.levelName || l.levelCode} <span className="text-muted-foreground">(per session)</span></span>
                      <span className="font-medium">{money(l.hourlyRateMinor, l.currency)}/hr</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* strengths (subjects — no per-subject price under the per-session model) */}
          <Card>
            <CardHeader><CardTitle>Strengths</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {d.subjects.length === 0 ? (
                <p className="text-sm text-muted-foreground">No subjects listed.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {d.subjects.map((s) => (
                    <li key={s.id} className="flex justify-between">
                      <span>{s.subjectName} <span className="text-muted-foreground">({s.levelCode} · {humanize(s.mode)})</span></span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* history */}
          <Card>
            <CardHeader><CardTitle>Review history</CardTitle></CardHeader>
            <CardContent className="pt-0">
              {d.reviews.length === 0 ? (
                <p className="text-sm text-muted-foreground">No transitions yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {d.reviews.map((r) => (
                    <li key={r.id} className="flex gap-2">
                      <span className="text-muted-foreground">{new Date(r.createdAt).toLocaleString()}</span>
                      <span className="capitalize">{humanize(r.fromStatus)} → {humanize(r.toStatus)}{r.note ? `: ${r.note}` : ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {/* sidebar: identity + decision */}
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Identity & checks</CardTitle></CardHeader>
            <CardContent className="space-y-3 pt-0 text-sm">
              <div className="text-muted-foreground">{d.phoneE164}</div>
              {d.bio && <p>{d.bio}</p>}
              <div className="flex flex-wrap gap-1.5">
                {d.badges.length === 0 && <span className="text-muted-foreground">No badges yet</span>}
                {d.badges.map((b) => (
                  <span key={b.badge} className="inline-flex items-center gap-1">
                    <Badge variant="outline" title={b.detail ?? undefined}>
                      {BADGE_LABEL[b.badge] ?? humanize(b.badge)}
                    </Badge>
                    {/* Every reader already filters `revoked_at`; until now nothing could set it. */}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="size-6 p-0 text-destructive"
                      title={`Withdraw the ${BADGE_LABEL[b.badge] ?? humanize(b.badge)} badge`}
                      disabled={busy}
                      onClick={() => { setRevoke(b.badge); setRevokeReason(''); }}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {MANUAL_BADGES.filter((m) => !d.badges.some((b) => b.badge === m.badge)).map((m) => (
                  <Button
                    key={m.badge}
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    title={m.hint}
                    onClick={() => { setGrant(m.badge); setGrantDetail(''); }}
                  >
                    + {BADGE_LABEL[m.badge]}
                  </Button>
                ))}
              </div>
              <CheckLine ok={d.hasGhanaCard} label="Ghana Card on file" />
              <CheckLine ok={d.kycConsentGranted} label="KYC consent granted" />
              <CheckLine ok={d.safetyDeclarationSigned} label="Child-safety declaration" />
              {d.rejectedReason && <p className="text-destructive">Reason: {d.rejectedReason}</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Decision</CardTitle></CardHeader>
            <CardContent className="space-y-2 pt-0">
              <Button variant="secondary" className="w-full" disabled={busy || !canClaim} onClick={() => run(() => api.claim(teacherId), 'Claimed for review')}>
                Claim for review
              </Button>
              <Button className="w-full" disabled={busy || !canDecide} onClick={() => run(() => api.decide(teacherId, { decision: 'approved', note: 'Approved' }), 'Teacher approved')}>
                Approve
              </Button>
              <Button variant="outline" className="w-full" disabled={busy || !canDecide} onClick={() => {
                const note = window.prompt('What more information is needed?');
                if (note) void run(() => api.decide(teacherId, { decision: 'more_info_required', note }), 'Requested more info');
              }}>
                Request more info
              </Button>
              <Button variant="ghost" className="w-full text-destructive" disabled={busy || !canDecide} onClick={() => {
                const note = window.prompt('Reason for rejection?');
                if (note) void run(() => api.decide(teacherId, { decision: 'rejected', note }), 'Teacher rejected');
              }}>
                Reject
              </Button>
              {canReopen && (
                <Button variant="secondary" className="w-full" disabled={busy} onClick={() => {
                  const note = window.prompt('Why is this rejection being reopened?');
                  if (note) void run(() => api.reopen(teacherId, note), 'Application reopened for review');
                }}>
                  Reopen for review
                </Button>
              )}
              {!canDecide && !canClaim && !canReopen && <p className="pt-1 text-xs text-muted-foreground">No actions available in the current status.</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={grant !== null} onOpenChange={(o) => !o && setGrant(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Award the {grant ? BADGE_LABEL[grant] : ''} badge</DialogTitle>
            <DialogDescription>
              {MANUAL_BADGES.find((m) => m.badge === grant)?.hint} Families see this badge in search, so
              only award it once you have checked it yourself.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="badge-detail">What did you verify? (optional)</Label>
            <Input
              id="badge-detail"
              value={grantDetail}
              maxLength={160}
              placeholder="e.g. Confirmed by the head teacher at Achimota School, 12 Sep"
              onChange={(e) => setGrantDetail(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setGrant(null)} disabled={busy}>Cancel</Button>
            <Button
              disabled={busy}
              onClick={() => {
                const badge = grant;
                if (!badge) return;
                setGrant(null);
                void run(
                  () => api.grantBadge(teacherId, { badge, detail: grantDetail.trim() || undefined }),
                  'Badge awarded',
                );
              }}
            >
              Award badge
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={revoke !== null} onOpenChange={(o) => !o && setRevoke(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Withdraw the {revoke ? BADGE_LABEL[revoke] : ''} badge</DialogTitle>
            <DialogDescription>
              It disappears from search and from the tutor's profile immediately. A family may have chosen
              this tutor because of it. The reason is recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="revoke-reason">Why are you withdrawing it?</Label>
            <Input
              id="revoke-reason"
              value={revokeReason}
              maxLength={500}
              placeholder="e.g. The school retracted their confirmation"
              onChange={(e) => setRevokeReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevoke(null)} disabled={busy}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={busy || revokeReason.trim().length < 5}
              onClick={() => {
                const badge = revoke;
                if (!badge) return;
                setRevoke(null);
                void run(
                  () => api.revokeBadge(teacherId, badge, { reason: revokeReason.trim() }),
                  'Badge withdrawn',
                );
              }}
            >
              Withdraw badge
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CheckLine({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={ok ? 'text-success' : 'text-destructive'}>{ok ? <Check className="size-4" /> : '✗'}</span>
      <span className={ok ? '' : 'text-muted-foreground'}>{label}</span>
    </div>
  );
}
