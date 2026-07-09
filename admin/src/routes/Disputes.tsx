import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { DISPUTE_STATUSES, type DisputeStatus } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { dateTime, humanize, money, statusVariant } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Filter = 'all' | DisputeStatus;

const ACTIVE: DisputeStatus[] = ['open', 'evidence_gathering', 'under_review'];

export function Disputes() {
  const api = useApi();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');

  const queue = useQuery({
    queryKey: ['admin', 'disputes', filter],
    queryFn: () => api.listDisputes(filter === 'all' ? undefined : filter),
  });

  const rows = queue.data ?? [];
  const awaiting = rows.filter((d) => ACTIVE.includes(d.status)).length;

  return (
    <>
      <PageHeader
        title="Disputes"
        description="Review the auto-snapshotted evidence, then rule — full/partial refund, teacher favour, or none."
        actions={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">All</option>
            {DISPUTE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="In this view" value={rows.length || '—'} />
        <Stat label="Awaiting ruling" value={rows.length ? awaiting : '—'} hint="Open · evidence · under review" />
        <Stat label="Filter" value={<span className="capitalize">{humanize(filter)}</span>} />
      </div>

      {queue.isLoading ? (
        <Loading label="Loading disputes…" />
      ) : queue.isError ? (
        <ErrorState>Couldn’t load disputes.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>No disputes in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Raised by</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Resolution</TableHead>
                  <TableHead className="text-right">Refund</TableHead>
                  <TableHead>Opened</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d) => (
                  <TableRow key={d.id} className="cursor-pointer" onClick={() => navigate(`/disputes/${d.id}`)}>
                    <TableCell>
                      <span className="capitalize">{d.raisedRole}</span> · <IdTag id={d.raisedBy} />
                    </TableCell>
                    <TableCell className="max-w-[22rem] truncate" title={d.reason}>
                      {d.reason}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(d.status)} className="capitalize">
                        {humanize(d.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="capitalize text-muted-foreground">
                      {d.resolution === 'none' ? '—' : humanize(d.resolution)}
                    </TableCell>
                    <TableCell className="text-right">{d.refundMinor ? money(d.refundMinor) : '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{dateTime(d.createdAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm">
                        Review <ChevronRight className="size-4" />
                      </Button>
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
