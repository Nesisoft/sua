import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/auth';
import { money } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/**
 * The chase list: live contracts whose current month has not been paid for.
 *
 * Sua's model is monthly prepay, so this is the queue that decides whether the
 * business actually collects. Rows are worst-first — paused, then overdue, then
 * by the size of the hole.
 */
export function UnfundedContracts() {
  const api = useApi();
  const q = useQuery({
    queryKey: ['admin', 'escrow', 'unfunded'],
    queryFn: () => api.listUnfundedContracts(),
  });

  const rows = q.data ?? [];
  const paused = rows.filter((r) => r.paused).length;
  const owed = rows.reduce((n, r) => n + (r.dueMinor - r.fundedMinor), 0);
  const atRisk = rows.reduce((n, r) => n + r.unfundedMinor, 0);

  return (
    <>
      <PageHeader
        title="Unfunded months"
        description="Live contracts whose current month has not been paid for. Lessons keep running until the tutor's unpaid delivered work hits the exposure cap — then they pause automatically until the parent funds."
        actions={
          <Button variant="outline" onClick={() => q.refetch()} disabled={q.isFetching}>
            Refresh
          </Button>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Unfunded contracts" value={rows.length || '—'} />
        <Stat label="Owed this month" value={rows.length ? money(owed) : '—'} hint="Due minus funded" />
        <Stat
          label="Tutor work at risk"
          value={rows.length ? money(atRisk) : '—'}
          hint={`${paused} contract${paused === 1 ? '' : 's'} paused`}
        />
      </div>

      {q.isLoading ? (
        <Loading label="Loading unfunded contracts…" />
      ) : q.isError ? (
        <ErrorState>Couldn’t load the unfunded queue.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>Every live contract is paid up for this month.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Contract</TableHead>
                  <TableHead>Parent</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead className="text-right">Due</TableHead>
                  <TableHead className="text-right">Funded</TableHead>
                  <TableHead className="text-right">Unpaid work</TableHead>
                  <TableHead>State</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.contractId} className={r.paused ? 'bg-destructive/5' : undefined}>
                    <TableCell>
                      <IdTag id={r.contractId} />
                    </TableCell>
                    <TableCell>
                      <IdTag id={r.parentId} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{r.period}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.dueMinor, r.currency)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.fundedMinor, r.currency)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.unfundedSessions > 0
                        ? `${money(r.unfundedMinor, r.currency)} · ${r.unfundedSessions}`
                        : '—'}
                    </TableCell>
                    <TableCell>
                      {r.paused ? (
                        <Badge variant="destructive">Paused</Badge>
                      ) : r.overdue ? (
                        <Badge variant="secondary">Overdue</Badge>
                      ) : (
                        <Badge variant="outline">Due</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}
