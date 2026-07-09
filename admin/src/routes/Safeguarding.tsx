import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { SAFEGUARDING_STATUSES, type SafeguardingStatus } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { dateTime, humanize, severityVariant, statusVariant } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader, Stat } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Filter = 'all' | SafeguardingStatus;

export function Safeguarding() {
  const api = useApi();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');

  const queue = useQuery({
    queryKey: ['admin', 'safeguarding', filter],
    queryFn: () => api.listSafeguardingCases(filter === 'all' ? undefined : filter),
  });

  const rows = queue.data ?? [];
  const open = rows.filter((c) => c.status !== 'resolved').length;
  const escalations = rows.filter((c) => c.severity === 'senior_escalation').length;

  return (
    <>
      <PageHeader
        title="Safeguarding"
        description="Child-safety cases — welfare escalations and conduct-complaint auto-pauses. Assign, investigate, resolve."
        actions={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">All</option>
            {SAFEGUARDING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="In this view" value={rows.length || '—'} />
        <Stat label="Open cases" value={rows.length ? open : '—'} hint="Open · investigating" />
        <Stat label="Senior escalations" value={rows.length ? escalations : '—'} hint="Welfare/safety" />
      </div>

      {queue.isLoading ? (
        <Loading label="Loading safeguarding cases…" />
      ) : queue.isError ? (
        <ErrorState>Couldn’t load safeguarding cases.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>No cases in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Assigned</TableHead>
                  <TableHead>Opened</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/safeguarding/${c.id}`)}>
                    <TableCell>
                      <IdTag id={c.teacherId} />
                    </TableCell>
                    <TableCell className="capitalize">{humanize(c.trigger)}</TableCell>
                    <TableCell>
                      <Badge variant={severityVariant(c.severity)} className="capitalize">
                        {humanize(c.severity)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(c.status)} className="capitalize">
                        {humanize(c.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>{c.assignedTo ? <IdTag id={c.assignedTo} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-muted-foreground">{dateTime(c.createdAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm">
                        Open <ChevronRight className="size-4" />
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
