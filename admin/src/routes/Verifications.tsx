import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { TEACHER_VERIF_STATUSES, type TeacherVerifStatus } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { dateTime, humanize, verifVariant } from '@/lib/format';
import { EmptyState, ErrorState, Loading, PageHeader, Stat } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Filter = 'active' | TeacherVerifStatus;

export function Verifications() {
  const api = useApi();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('active');

  const queue = useQuery({
    queryKey: ['admin', 'verifications', filter],
    queryFn: () => api.listQueue(filter === 'active' ? undefined : filter),
  });
  const kpi = useQuery({ queryKey: ['admin', 'approval-kpi'], queryFn: () => api.approvalTimeKpi() });

  return (
    <>
      <PageHeader
        title="Verifications"
        description="Three-gate teacher vetting — review documents, call referees, decide."
        actions={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="active">Active queue</option>
            {TEACHER_VERIF_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="In this view" value={queue.data?.length ?? '—'} />
        <Stat label="Avg approval time" value={kpi.data ? formatDuration(kpi.data.averageSeconds) : '—'} hint={kpi.data ? `${kpi.data.sampleSize} approved` : undefined} />
        <Stat label="Slowest" value={kpi.data ? formatDuration(kpi.data.maxSeconds) : '—'} />
      </div>

      {queue.isLoading ? (
        <Loading label="Loading queue…" />
      ) : queue.isError ? (
        <ErrorState>Couldn’t load the verification queue.</ErrorState>
      ) : (queue.data?.length ?? 0) === 0 ? (
        <EmptyState>No applications in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-center">Subjects</TableHead>
                  <TableHead className="text-center">Docs</TableHead>
                  <TableHead className="text-center">Refs</TableHead>
                  <TableHead>Submitted</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {queue.data?.map((item) => (
                  <TableRow key={item.teacherId} className="cursor-pointer" onClick={() => navigate(`/verifications/${item.teacherId}`)}>
                    <TableCell>
                      <div className="font-medium">{item.fullName ?? '—'}</div>
                      <div className="text-xs text-muted-foreground">{item.phoneE164 ?? ''}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={verifVariant(item.verificationStatus)} className="capitalize">
                        {humanize(item.verificationStatus)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center">{item.subjectCount}</TableCell>
                    <TableCell className="text-center">{item.documentCount}</TableCell>
                    <TableCell className="text-center">{item.referenceCount}</TableCell>
                    <TableCell className="text-muted-foreground">{dateTime(item.submittedAt)}</TableCell>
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

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)}h`;
  return `${(seconds / 86400).toFixed(1)}d`;
}
