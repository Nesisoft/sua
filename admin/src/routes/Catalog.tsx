import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX2, Pencil, Plus, Trash2 } from 'lucide-react';
import type { CatalogCurrency, CatalogFeeRule, CatalogLevel, CatalogPricingBand, CatalogSubject } from '@/api';
import type { HolidayDto } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { bpsToPct as toPct, money, pctToBps as toBps, shortDate } from '@/lib/format';
import { ErrorState, Loading, PageHeader } from '@/components/common';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const bpsPct = (v: number) => `${(v / 100).toFixed(v % 100 ? 2 : 0)}%`;
const toMinor = (s: string) => Math.round(Number(s || '0') * 100);
const toMajor = (n: number) => (n / 100).toFixed(2);

type DialogState =
  | { kind: 'subject'; entity?: CatalogSubject }
  | { kind: 'level'; entity?: CatalogLevel }
  | { kind: 'band'; entity?: CatalogPricingBand }
  | { kind: 'fee'; entity?: CatalogFeeRule }
  | { kind: 'currency'; entity?: CatalogCurrency }
  | { kind: 'holiday' }
  | { kind: 'holiday-remove'; holiday: HolidayDto }
  | null;

export function Catalog() {
  const api = useApi();
  const currencies = useQuery({ queryKey: ['admin', 'catalog', 'currencies'], queryFn: () => api.listCurrencies() });
  const levels = useQuery({ queryKey: ['admin', 'catalog', 'levels'], queryFn: () => api.listLevels() });
  const subjects = useQuery({ queryKey: ['admin', 'catalog', 'subjects'], queryFn: () => api.listSubjects() });
  const bands = useQuery({ queryKey: ['admin', 'catalog', 'pricing-bands'], queryFn: () => api.listPricingBands() });
  const feeRules = useQuery({ queryKey: ['admin', 'catalog', 'fee-rules'], queryFn: () => api.listFeeRules() });
  const holidays = useQuery({ queryKey: ['admin', 'catalog', 'holidays'], queryFn: () => api.listHolidays() });
  const today = new Date().toISOString().slice(0, 10);
  const [dialog, setDialog] = useState<DialogState>(null);

  const levelName = useMemo(() => {
    const m = new Map<number, string>();
    for (const l of levels.data ?? []) m.set(l.id, l.code);
    return (id: number) => m.get(id) ?? `#${id}`;
  }, [levels.data]);

  const newBtn = (kind: NonNullable<DialogState>['kind'], label: string) => (
    <Button size="sm" onClick={() => setDialog({ kind } as DialogState)}>
      <Plus className="size-4" /> {label}
    </Button>
  );
  const editBtn = (d: DialogState) => (
    <Button variant="ghost" size="sm" onClick={() => setDialog(d)}>
      <Pencil className="size-4" /> Edit
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Catalog & pricing"
        description="Manage curriculum levels, subjects, pricing bands, fee rules, currencies and public holidays. Retiring a catalog entry uses soft-deactivation / effective-dating — nothing is hard-deleted; a holiday can be removed outright, which puts its lessons back."
      />

      <Tabs defaultValue="subjects">
        <TabsList>
          <TabsTrigger value="subjects">Subjects</TabsTrigger>
          <TabsTrigger value="levels">Levels</TabsTrigger>
          <TabsTrigger value="bands">Pricing bands</TabsTrigger>
          <TabsTrigger value="fees">Fee rules</TabsTrigger>
          <TabsTrigger value="currencies">Currencies</TabsTrigger>
          <TabsTrigger value="holidays">Holidays</TabsTrigger>
        </TabsList>

        <TabsContent value="subjects">
          <Toolbar>{newBtn('subject', 'New subject')}</Toolbar>
          <QueryCard q={subjects} empty="No subjects yet.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead>Level</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(subjects.data ?? []).map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell>{levelName(s.levelId)}</TableCell>
                    <TableCell>{activeBadge(s.isActive)}</TableCell>
                    <TableCell className="text-right">{editBtn({ kind: 'subject', entity: s })}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>

        <TabsContent value="levels">
          <Toolbar>{newBtn('level', 'New level')}</Toolbar>
          <QueryCard q={levels} empty="No levels yet.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Exam context</TableHead>
                  <TableHead className="text-center">Order</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(levels.data ?? []).map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="font-medium">{l.code}</TableCell>
                    <TableCell>{l.name}</TableCell>
                    <TableCell className="text-muted-foreground">{l.examContext ?? '—'}</TableCell>
                    <TableCell className="text-center">{l.sortOrder}</TableCell>
                    <TableCell>{activeBadge(l.isActive)}</TableCell>
                    <TableCell className="text-right">{editBtn({ kind: 'level', entity: l })}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>

        <TabsContent value="bands">
          <Toolbar>{newBtn('band', 'New band')}</Toolbar>
          <QueryCard q={bands} empty="No pricing bands yet.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Level</TableHead>
                  <TableHead>Currency</TableHead>
                  <TableHead className="text-right">Min / hr</TableHead>
                  <TableHead className="text-right">Max / hr</TableHead>
                  <TableHead>Effective</TableHead>
                  <TableHead />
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
                    <TableCell className="text-right">{editBtn({ kind: 'band', entity: b })}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>

        <TabsContent value="fees">
          <Toolbar>{newBtn('fee', 'New fee rule')}</Toolbar>
          <QueryCard q={feeRules} empty="No fee rules yet.">
            <div className="space-y-4">
              {(feeRules.data ?? []).map((f) => (
                <Card key={f.id}>
                  <CardContent className="p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <div className="font-display font-semibold">
                        {f.currency}{' '}
                        <span className="text-sm font-normal text-muted-foreground">
                          · {shortDate(f.effectiveFrom)} → {f.effectiveTo ? shortDate(f.effectiveTo) : 'open'}
                        </span>
                      </div>
                      {editBtn({ kind: 'fee', entity: f })}
                    </div>
                    <div className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                      <Field label="Booking fee" value={`${money(f.bookingFeeMinMinor, f.currency)} – ${money(f.bookingFeeMaxMinor, f.currency)}`} />
                      <Field label="Booking fee %" value={bpsPct(f.bookingFeePctBps)} />
                      <Field label="Commission" value={bpsPct(f.commissionBps)} />
                      <Field label="2nd-ward discount" value={bpsPct(f.ward2DiscountBps)} />
                      <Field label="3rd+-ward discount" value={bpsPct(f.ward3plusDiscountBps)} />
                      <Field label="No-access fee" value={bpsPct(f.noAccessFeeBps)} />
                      <Field label="Trial days" value={String(f.trialDays)} />
                      <Field label="Min contract" value={`${f.minContractMonths} months`} />
                      <Field label="Escrow auto-release" value={`${f.escrowAutoreleaseHours}h`} />
                      <Field label="Dispute window" value={`${f.disputeWindowHours}h`} />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </QueryCard>
        </TabsContent>

        <TabsContent value="currencies">
          <Toolbar>{newBtn('currency', 'New currency')}</Toolbar>
          <QueryCard q={currencies} empty="No currencies yet.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Symbol</TableHead>
                  <TableHead className="text-center">Minor unit</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead />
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
                    <TableCell className="text-right">{editBtn({ kind: 'currency', entity: c })}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>

        <TabsContent value="holidays">
          <p className="mb-3 text-sm text-muted-foreground">
            No lessons are created on these days. Adding one takes that day’s lessons off every
            timetable and tells each family and tutor; removing it puts them back. Enter each date
            yourself — public holidays move from year to year.
          </p>
          <Toolbar>
            <Button size="sm" onClick={() => setDialog({ kind: 'holiday' })}>
              <Plus className="size-4" /> Add holiday
            </Button>
          </Toolbar>
          <QueryCard q={holidays} empty="No holidays yet. Lessons are created on every day of the week a family has booked.">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Holiday</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(holidays.data ?? []).map((h) => {
                  const past = h.date < today;
                  return (
                    <TableRow key={h.id} className={past ? 'text-muted-foreground' : undefined}>
                      <TableCell className="font-medium">{calendarDay(h.date)}</TableCell>
                      <TableCell>
                        {h.label}
                        {past && <Badge variant="secondary" className="ml-2">past</Badge>}
                      </TableCell>
                      <TableCell className="text-right">
                        {!past && (
                          <Button variant="ghost" size="sm" onClick={() => setDialog({ kind: 'holiday-remove', holiday: h })}>
                            <Trash2 className="size-4" /> Remove
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </QueryCard>
        </TabsContent>
      </Tabs>

      {dialog?.kind === 'subject' && <SubjectDialog entity={dialog.entity} levels={levels.data ?? []} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'level' && <LevelDialog entity={dialog.entity} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'band' && <BandDialog entity={dialog.entity} levels={levels.data ?? []} currencies={currencies.data ?? []} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'fee' && <FeeRuleDialog entity={dialog.entity} currencies={currencies.data ?? []} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'currency' && <CurrencyDialog entity={dialog.entity} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'holiday' && <HolidayDialog today={today} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'holiday-remove' && <RemoveHolidayDialog holiday={dialog.holiday} onClose={() => setDialog(null)} />}
    </>
  );
}

/** Shared save-mutation (no variables → mutate() takes no args). */
function useSave(fn: () => Promise<unknown>, onClose: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      toast.success('Saved');
      await qc.invalidateQueries({ queryKey: ['admin', 'catalog'] });
      onClose();
    },
    onError: (err) => toast.error(messageOf(err)),
  });
}

function FormDialog({ title, onClose, onSave, saving, disabled, children }: {
  title: string;
  onClose: () => void;
  onSave: () => void;
  saving: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="grid gap-4">{children}</div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={onSave} disabled={saving || disabled}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

const selectCls = 'flex h-10 w-full rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function SubjectDialog({ entity, levels, onClose }: { entity?: CatalogSubject; levels: CatalogLevel[]; onClose: () => void }) {
  const api = useApi();
  const [name, setName] = useState(entity?.name ?? '');
  const [levelId, setLevelId] = useState(entity?.levelId ?? levels[0]?.id ?? 1);
  const [active, setActive] = useState(entity?.isActive ?? true);
  const save = useSave(() => (entity ? api.updateSubject(entity.id, { name, levelId, isActive: active }) : api.createSubject({ name, levelId })), onClose);
  return (
    <FormDialog title={entity ? 'Edit subject' : 'New subject'} onClose={onClose} saving={save.isPending} disabled={name.trim().length < 2} onSave={() => save.mutate()}>
      <Row label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Mathematics" /></Row>
      <Row label="Level">
        <select className={selectCls} value={levelId} onChange={(e) => setLevelId(Number(e.target.value))}>
          {levels.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
        </select>
      </Row>
      {entity && <Check label="Active (uncheck to retire)" checked={active} onChange={setActive} />}
    </FormDialog>
  );
}

function LevelDialog({ entity, onClose }: { entity?: CatalogLevel; onClose: () => void }) {
  const api = useApi();
  const [code, setCode] = useState(entity?.code ?? '');
  const [name, setName] = useState(entity?.name ?? '');
  const [exam, setExam] = useState(entity?.examContext ?? '');
  const [sort, setSort] = useState(entity ? String(entity.sortOrder) : '');
  const [active, setActive] = useState(entity?.isActive ?? true);
  const save = useSave(
    () =>
      entity
        ? api.updateLevel(entity.id, { code, name, examContext: exam || null, sortOrder: sort ? Number(sort) : undefined, isActive: active })
        : api.createLevel({ code, name, examContext: exam || null, sortOrder: sort ? Number(sort) : undefined }),
    onClose,
  );
  return (
    <FormDialog title={entity ? 'Edit level' : 'New level'} onClose={onClose} saving={save.isPending} disabled={!code.trim() || !name.trim()} onSave={() => save.mutate()}>
      <Row label="Code"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="JHS1" /></Row>
      <Row label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Junior High 1" /></Row>
      <Row label="Exam context (optional)"><Input value={exam} onChange={(e) => setExam(e.target.value)} placeholder="BECE" /></Row>
      <Row label="Sort order (blank = next)"><Input value={sort} onChange={(e) => setSort(e.target.value)} inputMode="numeric" placeholder="auto" /></Row>
      {entity && <Check label="Active (uncheck to retire)" checked={active} onChange={setActive} />}
    </FormDialog>
  );
}

function BandDialog({ entity, levels, currencies, onClose }: { entity?: CatalogPricingBand; levels: CatalogLevel[]; currencies: CatalogCurrency[]; onClose: () => void }) {
  const api = useApi();
  const [levelId, setLevelId] = useState(entity?.levelId ?? levels[0]?.id ?? 1);
  const [currency, setCurrency] = useState(entity?.currency ?? currencies[0]?.code ?? 'GHS');
  const [min, setMin] = useState(entity ? toMajor(entity.minRateMinor) : '');
  const [max, setMax] = useState(entity ? toMajor(entity.maxRateMinor) : '');
  const [close, setClose] = useState(entity?.effectiveTo ?? '');
  const save = useSave(
    () =>
      entity
        ? api.updatePricingBand(entity.id, { minRateMinor: toMinor(min), maxRateMinor: toMinor(max), effectiveTo: close || null })
        : api.createPricingBand({ levelId, currency, minRateMinor: toMinor(min), maxRateMinor: toMinor(max) }),
    onClose,
  );
  return (
    <FormDialog title={entity ? 'Edit pricing band' : 'New pricing band'} onClose={onClose} saving={save.isPending} disabled={!min || !max} onSave={() => save.mutate()}>
      {!entity && (
        <>
          <Row label="Level">
            <select className={selectCls} value={levelId} onChange={(e) => setLevelId(Number(e.target.value))}>
              {levels.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
            </select>
          </Row>
          <Row label="Currency">
            <select className={selectCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
            </select>
          </Row>
        </>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Row label="Min / hr"><Input value={min} onChange={(e) => setMin(e.target.value)} inputMode="decimal" placeholder="50.00" /></Row>
        <Row label="Max / hr"><Input value={max} onChange={(e) => setMax(e.target.value)} inputMode="decimal" placeholder="200.00" /></Row>
      </div>
      {entity && <Row label="Close on (effective_to, blank = open)"><Input type="date" value={close} onChange={(e) => setClose(e.target.value)} /></Row>}
    </FormDialog>
  );
}

function FeeRuleDialog({ entity, currencies, onClose }: { entity?: CatalogFeeRule; currencies: CatalogCurrency[]; onClose: () => void }) {
  const api = useApi();
  const [currency, setCurrency] = useState(entity?.currency ?? currencies[0]?.code ?? 'GHS');
  const [feeMin, setFeeMin] = useState(entity ? toMajor(entity.bookingFeeMinMinor) : '80');
  const [feeMax, setFeeMax] = useState(entity ? toMajor(entity.bookingFeeMaxMinor) : '80');
  const [feePct, setFeePct] = useState(entity ? toPct(entity.bookingFeePctBps) : '0');
  const [commission, setCommission] = useState(entity ? toPct(entity.commissionBps) : '15');
  const [ward2, setWard2] = useState(entity ? toPct(entity.ward2DiscountBps) : '10');
  const [ward3, setWard3] = useState(entity ? toPct(entity.ward3plusDiscountBps) : '15');
  const [noAccess, setNoAccess] = useState(entity ? toPct(entity.noAccessFeeBps) : '30');
  const [trial, setTrial] = useState(entity ? String(entity.trialDays) : '14');
  const [minMonths, setMinMonths] = useState(entity ? String(entity.minContractMonths) : '3');
  const [escrowH, setEscrowH] = useState(entity ? String(entity.escrowAutoreleaseHours) : '72');
  const [disputeH, setDisputeH] = useState(entity ? String(entity.disputeWindowHours) : '48');
  const [close, setClose] = useState(entity?.effectiveTo ?? '');

  const payload = {
    bookingFeeMinMinor: toMinor(feeMin),
    bookingFeeMaxMinor: toMinor(feeMax),
    bookingFeePctBps: toBps(feePct),
    commissionBps: toBps(commission),
    ward2DiscountBps: toBps(ward2),
    ward3plusDiscountBps: toBps(ward3),
    noAccessFeeBps: toBps(noAccess),
    trialDays: Number(trial),
    minContractMonths: Number(minMonths),
    escrowAutoreleaseHours: Number(escrowH),
    disputeWindowHours: Number(disputeH),
  };
  const save = useSave(
    () => (entity ? api.updateFeeRule(entity.id, { ...payload, effectiveTo: close || null }) : api.createFeeRule({ currency, ...payload })),
    onClose,
  );
  return (
    <FormDialog title={entity ? 'Edit fee rule' : 'New fee rule'} onClose={onClose} saving={save.isPending} onSave={() => save.mutate()}>
      {!entity && (
        <Row label="Currency">
          <select className={selectCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
          </select>
        </Row>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Row label="Booking fee min"><Input value={feeMin} onChange={(e) => setFeeMin(e.target.value)} inputMode="decimal" /></Row>
        <Row label="Booking fee max"><Input value={feeMax} onChange={(e) => setFeeMax(e.target.value)} inputMode="decimal" /></Row>
        <Row label="Booking fee %"><Input value={feePct} onChange={(e) => setFeePct(e.target.value)} inputMode="decimal" /></Row>
        <Row label="Commission %"><Input value={commission} onChange={(e) => setCommission(e.target.value)} inputMode="decimal" /></Row>
        <Row label="2nd-ward discount %"><Input value={ward2} onChange={(e) => setWard2(e.target.value)} inputMode="decimal" /></Row>
        <Row label="3rd+-ward discount %"><Input value={ward3} onChange={(e) => setWard3(e.target.value)} inputMode="decimal" /></Row>
        <Row label="No-access fee %"><Input value={noAccess} onChange={(e) => setNoAccess(e.target.value)} inputMode="decimal" /></Row>
        <Row label="Trial days"><Input value={trial} onChange={(e) => setTrial(e.target.value)} inputMode="numeric" /></Row>
        <Row label="Min contract (months)"><Input value={minMonths} onChange={(e) => setMinMonths(e.target.value)} inputMode="numeric" /></Row>
        <Row label="Escrow auto-release (h)"><Input value={escrowH} onChange={(e) => setEscrowH(e.target.value)} inputMode="numeric" /></Row>
        <Row label="Dispute window (h)"><Input value={disputeH} onChange={(e) => setDisputeH(e.target.value)} inputMode="numeric" /></Row>
      </div>
      <p className="text-xs text-muted-foreground">
        Set either window to <span className="font-medium">0</span> to release funds on the next settlement sweep with no wait — the dispute window is the parent&apos;s buffer to contest before the teacher is paid, so <span className="font-medium">0</span> means no buffer (intended for testing).
      </p>
      {entity && <Row label="Close on (effective_to, blank = open)"><Input type="date" value={close} onChange={(e) => setClose(e.target.value)} /></Row>}
    </FormDialog>
  );
}

function CurrencyDialog({ entity, onClose }: { entity?: CatalogCurrency; onClose: () => void }) {
  const api = useApi();
  const [code, setCode] = useState(entity?.code ?? '');
  const [name, setName] = useState(entity?.name ?? '');
  const [symbol, setSymbol] = useState(entity?.symbol ?? '');
  const [minor, setMinor] = useState(entity ? String(entity.minorUnit) : '2');
  const [active, setActive] = useState(entity?.isActive ?? true);
  const save = useSave(
    () =>
      entity
        ? api.updateCurrency(entity.code, { name, symbol, minorUnit: Number(minor), isActive: active })
        : api.createCurrency({ code: code.toUpperCase(), name, symbol, minorUnit: Number(minor) }),
    onClose,
  );
  return (
    <FormDialog title={entity ? 'Edit currency' : 'New currency'} onClose={onClose} saving={save.isPending} disabled={(!entity && code.trim().length !== 3) || !name.trim() || !symbol.trim()} onSave={() => save.mutate()}>
      {!entity && <Row label="Code (3 letters)"><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={3} placeholder="GHS" /></Row>}
      <Row label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ghana Cedi" /></Row>
      <div className="grid grid-cols-2 gap-4">
        <Row label="Symbol"><Input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="GH₵" /></Row>
        <Row label="Minor unit"><Input value={minor} onChange={(e) => setMinor(e.target.value)} inputMode="numeric" /></Row>
      </div>
      {entity && <Check label="Active" checked={active} onChange={setActive} />}
    </FormDialog>
  );
}

/** 'Fri 25 Dec 2026' — a holiday is a calendar day, so it is read in UTC (Ghana time). */
function calendarDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function HolidayDialog({ today, onClose }: { today: string; onClose: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const [date, setDate] = useState('');
  const [label, setLabel] = useState('');
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today;
  // Asked before anyone confirms: adding a holiday removes real lessons.
  const impact = useQuery({
    queryKey: ['admin', 'catalog', 'holidays', 'impact', date],
    queryFn: () => api.holidayImpact(date),
    enabled: validDate,
  });
  const save = useMutation({
    mutationFn: () => api.addHoliday({ date, label: label.trim() }),
    onSuccess: async (res) => {
      toast.success(
        res.lessonsRemoved
          ? `Holiday added — ${plural(res.lessonsRemoved, 'lesson')} taken off ${plural(res.arrangements, 'timetable')}`
          : 'Holiday added',
      );
      await qc.invalidateQueries({ queryKey: ['admin'] });
      onClose();
    },
    onError: (err) => toast.error(messageOf(err)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a holiday</DialogTitle></DialogHeader>
        <div className="grid gap-4">
          <Row label="Date"><Input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} /></Row>
          <Row label="Name"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Christmas Day" maxLength={60} /></Row>
          {validDate && (
            <div className="flex gap-2 rounded-md border bg-muted/40 p-3 text-sm">
              <CalendarX2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>
                {impact.isLoading
                  ? 'Checking that day’s lessons…'
                  : impact.isError
                    ? 'Couldn’t check that day’s lessons. You can still add the holiday.'
                    : impact.data && impact.data.lessons > 0
                      ? `This takes ${plural(impact.data.lessons, 'lesson')} across ${plural(impact.data.arrangements, 'arrangement')} off the timetable, and tells each family and tutor.`
                      : 'No lessons are booked that day yet, and none will be created.'}
              </span>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !validDate || label.trim().length < 2}>
            {save.isPending ? 'Adding…' : 'Add holiday'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveHolidayDialog({ holiday, onClose }: { holiday: HolidayDto; onClose: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.removeHoliday(holiday.id),
    onSuccess: async (res) => {
      toast.success(
        res.lessonsRestored
          ? `Holiday removed — ${plural(res.lessonsRestored, 'lesson')} back on the timetable`
          : 'Holiday removed',
      );
      await qc.invalidateQueries({ queryKey: ['admin'] });
      onClose();
    },
    onError: (err) => toast.error(messageOf(err)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Remove {holiday.label}?</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">
          Lessons on {calendarDay(holiday.date)} are put back for every arrangement that meets that
          day, and each family and tutor is told.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Keep it</Button>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending ? 'Removing…' : 'Remove holiday'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-3 flex justify-end">{children}</div>;
}

function QueryCard({ q, empty, children }: { q: { isLoading: boolean; isError: boolean; data?: unknown[] }; empty: string; children: ReactNode }) {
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
  return <Badge variant={active ? 'success' : 'secondary'}>{active ? 'active' : 'inactive'}</Badge>;
}
