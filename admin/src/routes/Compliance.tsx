import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { EraseUserResponse } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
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
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function Compliance() {
  const api = useApi();
  const coverage = useQuery({ queryKey: ['admin', 'consent-coverage'], queryFn: () => api.getConsentCoverage() });

  const [eraseId, setEraseId] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastErase, setLastErase] = useState<EraseUserResponse | null>(null);

  async function erase() {
    setBusy(true);
    try {
      const res = await api.eraseUser(eraseId.trim());
      setLastErase(res);
      setConfirmOpen(false);
      setEraseId('');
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
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 space-y-1.5" style={{ minWidth: 260 }}>
              <Label htmlFor="eraseId">User id (UUID)</Label>
              <Input id="eraseId" value={eraseId} onChange={(e) => setEraseId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />
            </div>
            <Button variant="destructive" disabled={busy || !eraseId.trim()} onClick={() => setConfirmOpen(true)}>
              Erase user
            </Button>
          </div>
          {lastErase && (
            <div className="rounded-md bg-muted p-3 text-xs">
              <div className="font-medium">
                Anonymized <IdTag id={lastErase.userId} /> · {dateTime(lastErase.anonymizedAt)}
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
              You are about to permanently anonymize <span className="font-mono text-xs">{eraseId.trim()}</span>. PII is
              scrubbed and the account is deactivated; ledger/session/payment records are kept for reconciliation. This
              is irreversible.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={erase}>
              {busy ? 'Anonymizing…' : 'Anonymize & deactivate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
