import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { AccountDeletionBlocker, DirectoryUserDto, EraseUserResponse } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, money } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { PersonRow, UserPicker, personLabel } from '@/components/pickers';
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
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function Compliance() {
  const api = useApi();
  const coverage = useQuery({ queryKey: ['admin', 'consent-coverage'], queryFn: () => api.getConsentCoverage() });

  const [eraseTarget, setEraseTarget] = useState<DirectoryUserDto | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastErase, setLastErase] = useState<(EraseUserResponse & { label: string }) | null>(null);
  // An erasure here skips the checks the apps make before Delete my account,
  // because it is how a stuck account gets closed. So the dialog asks the same
  // question first and makes the operator say they have looked: a request that
  // came in through the website would otherwise be erased with earnings still
  // in the wallet or lessons still booked.
  const check = useQuery({
    queryKey: ['admin', 'deletion-check', eraseTarget?.id],
    queryFn: () => api.getDeletionCheck(eraseTarget!.id),
    enabled: confirmOpen && !!eraseTarget,
    staleTime: 0,
  });
  const [ackBlockers, setAckBlockers] = useState(false);
  const blockers = check.data?.blockers ?? [];
  const canConfirm = check.isSuccess && (blockers.length === 0 || ackBlockers);

  function openConfirm() {
    setAckBlockers(false);
    setConfirmOpen(true);
  }

  async function erase() {
    setBusy(true);
    try {
      if (!eraseTarget) return;
      const res = await api.eraseUser(eraseTarget.id);
      setLastErase({ ...res, label: personLabel(eraseTarget) });
      setConfirmOpen(false);
      setEraseTarget(null);
      await coverage.refetch();
      toast.success(`User anonymized — ${res.anonymized.length} record group(s) scrubbed`);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const gaps = coverage.data?.gaps ?? [];
  const versions = Object.entries(coverage.data?.currentVersions ?? {});

  return (
    <>
      <PageHeader
        title="Compliance (Act 843)"
        description="Data-subject rights under Ghana's Data Protection Act. Monitor consent coverage and action right-to-erasure requests."
        actions={
          <Button variant="outline" size="sm" disabled={coverage.isFetching} onClick={() => coverage.refetch()}>
            <RefreshCw className={cn('size-4', coverage.isFetching && 'animate-spin')} /> Re-check
          </Button>
        }
      />

      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Consent coverage</h2>
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <Stat label="Users checked" value={coverage.data ? coverage.data.totalChecked : '—'} />
        <Stat
          label="Never consented"
          value={coverage.data ? gaps.filter((g) => g.missing.length > 0).length : '—'}
          hint="No lawful basis on file"
        />
        <Stat
          label="On superseded text"
          value={coverage.data ? gaps.filter((g) => g.outdated.length > 0).length : '—'}
          hint="Agreed to an older policy version"
        />
      </div>

      {versions.length > 0 && (
        <p className="mb-4 text-xs text-muted-foreground">
          Measured against{' '}
          {versions.map(([type, version], i) => (
            <span key={type}>
              {i > 0 && ' · '}
              <span className="capitalize">{humanize(type)}</span>{' '}
              <span className="font-mono">{version}</span>
            </span>
          ))}
          . A consent given against an earlier version is not live consent under Act 843 — the apps
          ask those users to re-accept at launch.
        </p>
      )}

      {coverage.isLoading ? (
        <Loading label="Checking consent coverage…" />
      ) : coverage.isError ? (
        <ErrorState>Couldn’t load consent coverage.</ErrorState>
      ) : gaps.length === 0 ? (
        <EmptyState>
          <span className="inline-flex items-center gap-2 text-success">
            <ShieldCheck className="size-4" /> Every checked user has consented to the current
            documents.
          </span>
        </EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Never consented</TableHead>
                  <TableHead>On superseded text</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {gaps.map((g) => (
                  <TableRow key={g.userId}>
                    <TableCell>
                      <IdTag id={g.userId} />
                    </TableCell>
                    <TableCell className="capitalize">{humanize(g.role)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        {g.missing.length === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          g.missing.map((c) => (
                            <Badge key={c} variant="destructive" className="capitalize">
                              {humanize(c)}
                            </Badge>
                          ))
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        {g.outdated.length === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          g.outdated.map((o) => (
                            <Badge key={o.type} variant="warning" className="capitalize">
                              {humanize(o.type)}{' '}
                              <span className="ml-1 font-mono normal-case opacity-70">
                                {o.acceptedVersion}
                              </span>
                            </Badge>
                          ))
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <ChildSafetyRenewalCard />

      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        Right to erasure
      </h2>
      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TriangleAlert className="size-4 text-destructive" /> Anonymize a user
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 pt-0">
          <p className="text-sm text-muted-foreground">
            Scrubs PII across the user, profiles, wards and referees, deletes KYC documents, withdraws consents, and
            deactivates the account. <span className="font-medium text-foreground">Ledger, session and payment rows
            are preserved</span> so the books still reconcile. This cannot be undone.
          </p>
          {/* Parents and tutors only. Staff accounts are provisioned out of band
              (admin:create), and listing colleagues in an irreversible picker only
              invites erasing the wrong one. */}
          <UserPicker
            label="Account to erase"
            roles={['parent', 'teacher']}
            value={eraseTarget}
            onChange={setEraseTarget}
            disabled={busy}
          />
          <Button variant="destructive" disabled={busy || !eraseTarget} onClick={openConfirm}>
            Erase user
          </Button>
          {lastErase && (
            <div className="rounded-md bg-muted p-3 text-xs">
              <div className="font-medium">
                Anonymized {lastErase.label} <IdTag id={lastErase.userId} /> · {dateTime(lastErase.anonymizedAt)}
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {lastErase.anonymized.map((a) => (
                  <Badge key={a} variant="secondary">
                    {humanize(a)}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={(o) => !o && setConfirmOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Erase this user?</DialogTitle>
            <DialogDescription>
              You are about to permanently anonymize this account. PII is
              scrubbed and the account is deactivated; ledger/session/payment records are kept for reconciliation. This
              is irreversible.
            </DialogDescription>
          </DialogHeader>
          {eraseTarget && (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
              <PersonRow user={eraseTarget} />
            </div>
          )}
          {check.isPending && <p className="text-sm text-muted-foreground">Checking what is still outstanding…</p>}
          {check.isError && (
            <div className="space-y-2 text-sm">
              <p className="text-destructive">
                Could not check this account for money or lessons still outstanding: {messageOf(check.error)}
              </p>
              <Button size="sm" variant="outline" onClick={() => void check.refetch()}>
                Try again
              </Button>
            </div>
          )}
          {check.isSuccess && blockers.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nothing is outstanding: no lessons running, no earnings to pay, no withdrawal in progress and no open
              dispute.
            </p>
          )}
          {check.isSuccess && blockers.length > 0 && (
            <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
              <p className="font-medium">Settle these first if you can — erasing does not:</p>
              <ul className="list-disc space-y-1 pl-5">
                {blockers.map((b) => (
                  <li key={b.code}>{blockerLabel(b)}</li>
                ))}
              </ul>
              <label className="flex items-start gap-2 pt-1">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={ackBlockers}
                  onChange={(e) => setAckBlockers(e.target.checked)}
                  disabled={busy}
                />
                <span>I have dealt with these, or they cannot be dealt with, and I still want to erase this account.</span>
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy || !canConfirm} onClick={erase}>
              {busy ? 'Anonymizing…' : 'Anonymize & deactivate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** What an outstanding obligation means for the operator about to erase. */
function blockerLabel(b: AccountDeletionBlocker): string {
  const n = b.count ?? 0;
  switch (b.code) {
    case 'live_contracts':
      return `${n} lesson arrangement${n === 1 ? '' : 's'} still running. End ${n === 1 ? 'it' : 'them'} first (Bookings → Cancel contract) so the family's unused money is refunded.`;
    case 'wallet_balance':
      return `${money(b.amountMinor ?? 0)} of earnings not yet paid out. Pay it first: after erasure there is nobody to pay it to.`;
    case 'pending_payouts':
      return `${n} withdrawal${n === 1 ? '' : 's'} still being sent. Wait for ${n === 1 ? 'it' : 'them'} to finish (Payouts).`;
    case 'open_disputes':
      return `${n} open dispute${n === 1 ? '' : 's'}. Rule on ${n === 1 ? 'it' : 'them'} first (Disputes), so the lesson money goes where it should.`;
  }
}

/**
 * Decision 6B: approved tutors who have not signed the Child Safety policy now
 * in force. They keep teaching through the grace period; after it they drop out
 * of search and new bookings until they sign. This is who to ring.
 */
function ChildSafetyRenewalCard() {
  const api = useApi();
  const report = useQuery({ queryKey: ['admin', 'child-safety-renewal'], queryFn: () => api.getChildSafetyRenewal() });

  return (
    <>
      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        Child Safety policy
      </h2>
      {report.isLoading ? (
        <Loading />
      ) : report.isError ? (
        <ErrorState>{messageOf(report.error)}</ErrorState>
      ) : report.data ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Version {report.data.currentVersion}</CardTitle>
            <p className="text-sm text-muted-foreground">
              Published {dateTime(report.data.publishedAt)}. Tutors who have not signed it drop out of search on{' '}
              {dateTime(report.data.deadline)} ({report.data.graceDays} days’ grace). Lessons already booked carry on.
            </p>
          </CardHeader>
          <CardContent className={report.data.unsigned.length ? 'p-0' : undefined}>
            {report.data.unsigned.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every approved tutor has signed it.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tutor</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Last signed</TableHead>
                    <TableHead>In search</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.data.unsigned.map((t) => (
                    <TableRow key={t.teacherId}>
                      <TableCell>{t.fullName ?? <IdTag id={t.teacherId} />}</TableCell>
                      <TableCell>{t.phoneE164 ?? '—'}</TableCell>
                      <TableCell>{t.signedVersion ?? 'Never'}</TableCell>
                      <TableCell>
                        {t.hidden ? (
                          <Badge variant="destructive">Hidden — not signed</Badge>
                        ) : (
                          <Badge variant="outline">Yes, until the deadline</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
