import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { BOOKING_STATUSES, type BookingStatus } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { dateTime, humanize, money, statusVariant } from '@/lib/format';
import { EmptyState, ErrorState, Loading, PageHeader, Stat } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Filter = 'awaiting' | BookingStatus;

export function Bookings() {
  const api = useApi();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('awaiting');

  const queue = useQuery({
    queryKey: ['admin', 'bookings', filter],
    queryFn: () => api.listBookingQueue(filter === 'awaiting' ? undefined : filter),
  });

  const rows = queue.data ?? [];
  const pendingValue = rows.reduce((sum, b) => sum + b.estimatedTotalMinor, 0);

  return (
    <>
      <PageHeader
        title="Booking match"
        description="Confirm a paid booking's commission + dates to create the contract, or reject with a refund."
        actions={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="awaiting">Awaiting match</option>
            {BOOKING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="In this view" value={rows.length || '—'} />
        <Stat label="Pipeline value" value={rows.length ? money(pendingValue) : '—'} hint="Sum of estimated totals" />
        <Stat label="Filter" value={<span className="capitalize">{humanize(filter)}</span>} />
      </div>

      {queue.isLoading ? (
        <Loading label="Loading booking queue…" />
      ) : queue.isError ? (
        <ErrorState>Couldn’t load the booking queue.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState>No bookings in this view.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Parent</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Est. total</TableHead>
                  <TableHead className="text-right">Booking fee</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.bookingId} className="cursor-pointer" onClick={() => navigate(`/bookings/${b.bookingId}`)}>
                    <TableCell className="font-medium">{b.parentName ?? '—'}</TableCell>
                    <TableCell>{b.teacherName ?? '—'}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(b.status)} className="capitalize">
                        {humanize(b.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">{money(b.estimatedTotalMinor, b.currency)}</TableCell>
                    <TableCell className="text-right">{money(b.bookingFeeMinor, b.currency)}</TableCell>
                    <TableCell className="text-muted-foreground">{dateTime(b.createdAt)}</TableCell>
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
