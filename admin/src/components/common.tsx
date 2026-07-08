import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Card, CardContent } from '@/components/ui/card';

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Loading({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-10 text-muted-foreground">
      <Loader2 className="size-4 animate-spin" /> {label ?? 'Loading…'}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">{children}</CardContent>
    </Card>
  );
}

export function ErrorState({ children }: { children: ReactNode }) {
  return (
    <Card>
      <CardContent className="py-8 text-center text-sm text-destructive">{children}</CardContent>
    </Card>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="mt-1 font-display text-2xl font-bold">{value}</div>
        {hint ? <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div> : null}
      </CardContent>
    </Card>
  );
}

/**
 * Compact, monospace short ID for people/entities the API returns by UUID only
 * (no name/phone). Full value shows on hover — enough for ops without a backend
 * name-resolution change.
 */
export function IdTag({ id, className }: { id: string | null | undefined; className?: string }) {
  if (!id) return <span className="text-muted-foreground">—</span>;
  const short = id.length <= 10 ? id : `${id.slice(0, 8)}…`;
  return (
    <span className={cn('font-mono text-xs', className)} title={id}>
      {short}
    </span>
  );
}

export function Placeholder({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState>This ops surface is coming in the next slice.</EmptyState>
    </>
  );
}
