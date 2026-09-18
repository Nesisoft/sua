import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, ExternalLink } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { humanize, money, verifVariant } from '@/lib/format';
import { Loading, PageHeader } from '@/components/common';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';

export function TeacherDetail() {
  const { teacherId = '' } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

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
                {d.badges.map((b) => <Badge key={b.badge} variant="outline" className="capitalize">{humanize(b.badge)}</Badge>)}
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
