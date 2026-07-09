import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/auth';
import { money, shortDate } from '@/lib/format';
import { ErrorState, Loading, PageHeader } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const bps = (v: number) => `${(v / 100).toFixed(v % 100 ? 2 : 0)}%`;

export function Catalog() {
  const api = useApi();
  const currencies = useQuery({ queryKey: ['admin', 'catalog', 'currencies'], queryFn: () => api.listCurrencies() });
  const levels = useQuery({ queryKey: ['admin', 'catalog', 'levels'], queryFn: () => api.listLevels() });
  const subjects = useQuery({ queryKey: ['admin', 'catalog', 'subjects'], queryFn: () => api.listSubjects() });
  const bands = useQuery({ queryKey: ['admin', 'catalog', 'pricing-bands'], queryFn: () => api.listPricingBands() });
  const feeRules = useQuery({ queryKey: ['admin', 'catalog', 'fee-rules'], queryFn: () => api.listFeeRules() });

  const levelName = useMemo(() => {
    const m = new Map<number, string>();
    for (const l of levels.data ?? []) m.set(l.id, l.code);
    return (id: number) => m.get(id) ?? `#${id}`;
  }, [levels.data]);

  return (
    <>
      <PageHeader
        title="Catalog & pricing"
        description="Read-only reference — curriculum levels, subjects, pricing bands, fee rules and currencies. Seeded via migrations; not editable from the console."
      />

      <Tabs defaultValue="subjects">
        <TabsList>
          <TabsTrigger value="subjects">Subjects</TabsTrigger>
          <TabsTrigger value="levels">Levels</TabsTrigger>
          <TabsTrigger value="bands">Pricing bands</TabsTrigger>
          <TabsTrigger value="fees">Fee rules</TabsTrigger>
          <TabsTrigger value="currencies">Currencies</TabsTrigger>
        </TabsList>

        <TabsContent value="subjects">
          <QueryCard q={subjects} empty="No subjects seeded.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead>Level</TableHead>
                  <TableHead>Active</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(subjects.data ?? []).map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell>{levelName(s.levelId)}</TableCell>
                    <TableCell>{activeBadge(s.isActive)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>

        <TabsContent value="levels">
          <QueryCard q={levels} empty="No levels seeded.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Exam context</TableHead>
                  <TableHead className="text-center">Order</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(levels.data ?? []).map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="font-medium">{l.code}</TableCell>
                    <TableCell>{l.name}</TableCell>
                    <TableCell className="text-muted-foreground">{l.examContext ?? '—'}</TableCell>
                    <TableCell className="text-center">{l.sortOrder}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>

        <TabsContent value="bands">
          <QueryCard q={bands} empty="No pricing bands configured.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Level</TableHead>
                  <TableHead>Currency</TableHead>
                  <TableHead className="text-right">Min / hr</TableHead>
                  <TableHead className="text-right">Max / hr</TableHead>
                  <TableHead>Effective</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(bands.data ?? []).map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">{levelName(b.levelId)}</TableCell>
                    <TableCell>{b.currency}</TableCell>
                    <TableCell className="text-right">{money(b.minRateMinor, b.currency)}</TableCell>
                    <TableCell className="text-right">{money(b.maxRateMinor, b.currency)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {shortDate(b.effectiveFrom)} → {b.effectiveTo ? shortDate(b.effectiveTo) : 'open'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>

        <TabsContent value="fees">
          <QueryCard q={feeRules} empty="No fee rules configured.">
            <div className="space-y-4">
              {(feeRules.data ?? []).map((f) => (
                <Card key={f.id}>
                  <CardContent className="grid gap-x-6 gap-y-2 p-5 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="Currency" value={f.currency} />
                    <Field label="Booking fee" value={`${money(f.bookingFeeMinMinor, f.currency)} – ${money(f.bookingFeeMaxMinor, f.currency)}`} />
                    <Field label="Booking fee %" value={bps(f.bookingFeePctBps)} />
                    <Field label="Commission" value={bps(f.commissionBps)} />
                    <Field label="2nd-ward discount" value={bps(f.ward2DiscountBps)} />
                    <Field label="3rd+-ward discount" value={bps(f.ward3plusDiscountBps)} />
                    <Field label="No-access fee" value={bps(f.noAccessFeeBps)} />
                    <Field label="Trial days" value={String(f.trialDays)} />
                    <Field label="Min contract" value={`${f.minContractMonths} months`} />
                    <Field label="Escrow auto-release" value={`${f.escrowAutoreleaseHours}h`} />
                    <Field label="Dispute window" value={`${f.disputeWindowHours}h`} />
                    <Field label="Effective" value={`${shortDate(f.effectiveFrom)} → ${f.effectiveTo ? shortDate(f.effectiveTo) : 'open'}`} />
                  </CardContent>
                </Card>
              ))}
            </div>
          </QueryCard>
        </TabsContent>

        <TabsContent value="currencies">
          <QueryCard q={currencies} empty="No currencies configured.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Symbol</TableHead>
                  <TableHead className="text-center">Minor unit</TableHead>
                  <TableHead>Active</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(currencies.data ?? []).map((c) => (
                  <TableRow key={c.code}>
                    <TableCell className="font-medium">{c.code}</TableCell>
                    <TableCell>{c.name}</TableCell>
                    <TableCell>{c.symbol}</TableCell>
                    <TableCell className="text-center">{c.minorUnit}</TableCell>
                    <TableCell>{activeBadge(c.isActive)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>
      </Tabs>
    </>
  );
}

function QueryCard({
  q,
  empty,
  children,
}: {
  q: { isLoading: boolean; isError: boolean; data?: unknown[] };
  empty: string;
  children: ReactNode;
}) {
  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState>Couldn’t load this catalog section.</ErrorState>;
  if ((q.data?.length ?? 0) === 0) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">{empty}</CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent className="p-0">{children}</CardContent>
    </Card>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-dashed py-1 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function activeBadge(active: boolean) {
  return (
    <Badge variant={active ? 'success' : 'secondary'}>{active ? 'active' : 'inactive'}</Badge>
  );
}
