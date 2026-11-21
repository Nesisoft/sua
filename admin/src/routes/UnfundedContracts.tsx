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
  // What families still have to pay, after what was paid and any credit — the
  // same figure their Pay button charges. "Due minus funded" missed credit, so it
  // overstated what a family owed whenever money reached the month another way.
  const stillOwed = (r: (typeof rows)[number]) => (r.outstandingMinor ?? 0) + (r.earlierBalanceMinor ?? 0);
  const owed = rows.reduce((n, r) => n + stillOwed(r), 0);
  const atRisk = rows.reduce((n, r) => n + r.unfundedMinor, 0);
  const short = rows.reduce((n, r) => n + r.shortfallMinor, 0);

  return (
    <>
      <PageHeader
        title="Unfunded months"
        description="Live contracts that owe money — this month unpaid, or an earlier month funded short. Every lesson is paid for before it happens: one still unpaid 3 hours before it starts is called off, and an arrangement whose lessons have been called off for 14 days with nothing paid ends (unused money refunded). “Lessons off” means lessons are being called off right now."
        actions={
          <Button variant="outline" onClick={() => q.refetch()} disabled={q.isFetching}>
            Refresh
          </Button>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Unfunded contracts" value={rows.length || '—'} />
        <Stat
          label="Still owed"
          value={rows.length ? money(owed) : '—'}
          hint="This month and earlier months, after credit"
        />
        <Stat
          label="Tutor work at risk"
          value={rows.length ? money(atRisk) : '—'}
          hint={`${paused} with lessons off`}
        />
        <Stat
          label="Can’t be paid yet"
          value={rows.length ? money(short) : '—'}
          hint="Escrow short of the lessons it has to cover"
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
                  <TableHead className="text-right">Still owed</TableHead>
                  <TableHead className="text-right">Unpaid work</TableHead>
                  <TableHead className="text-right">Short by</TableHead>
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
                    <TableCell
                      className="text-right tabular-nums"
                      title={
                        r.earlierBalanceMinor
                          ? `This month ${money(r.outstandingMinor ?? 0, r.currency)} · earlier months ${money(r.earlierBalanceMinor, r.currency)}`
                          : undefined
                      }
                    >
                      {stillOwed(r) > 0 ? money(stillOwed(r), r.currency) : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.unfundedSessions > 0
                        ? `${money(r.unfundedMinor, r.currency)} · ${r.unfundedSessions}`
                        : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {/* Escrow that cannot cover the lessons it has to. Includes
                          a part-funded month, which the pause rule treats as
                          funded — so this is the only place it shows. */}
                      {r.shortfallMinor > 0 ? (
                        <span className="font-medium text-destructive">
                          {money(r.shortfallMinor, r.currency)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      {r.paused ? (
                        <Badge variant="destructive">Lessons off</Badge>
                      ) : r.overdue ? (
                        <Badge variant="secondary">Overdue</Badge>
                      ) : (r.outstandingMinor ?? 0) === 0 && (r.earlierBalanceMinor ?? 0) > 0 ? (
                        <Badge variant="secondary">Earlier month owing</Badge>
                      ) : (r.outstandingMinor ?? 0) === 0 ? (
                        // Listed only because escrow is short of a lesson it has to
                        // cover; there is nothing the family can be asked for yet.
                        <Badge variant="outline">Short</Badge>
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
