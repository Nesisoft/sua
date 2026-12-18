import { NavLink, Outlet } from 'react-router-dom';
import {
  Banknote,
  BarChart3,
  BookOpenCheck,
  CalendarClock,
  Clock,
  CreditCard,
  FileLock2,
  Handshake,
  HeartPulse,
  Library,
  LogOut,
  MessagesSquare,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Star,
  Undo2,
  UserRoundCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import suaMark from '@/assets/sua-mark.png';

const NAV = [
  { to: '/verifications', label: 'Verifications', icon: ShieldCheck },
  { to: '/bookings', label: 'Booking match', icon: Handshake },
  { to: '/sessions', label: 'Sessions', icon: CalendarClock },
  { to: '/disputes', label: 'Disputes', icon: Scale },
  { to: '/safeguarding', label: 'Safeguarding', icon: ShieldAlert },
  { to: '/tutor-photos', label: 'Tutor photos', icon: UserRoundCheck },
  { to: '/reviews', label: 'Reviews', icon: Star },
  { to: '/welfare-reports', label: 'Welfare reports', icon: HeartPulse },
  { to: '/unfunded', label: 'Unfunded months', icon: Banknote },
  { to: '/payouts', label: 'Payouts', icon: Banknote },
  { to: '/refunds', label: 'Refunds', icon: Undo2 },
  { to: '/payments', label: 'Payments', icon: CreditCard },
  { to: '/reconciliation', label: 'Reconciliation', icon: BookOpenCheck },
  { to: '/metrics', label: 'Metrics', icon: BarChart3 },
  { to: '/catalog', label: 'Catalog', icon: Library },
  { to: '/scheduler', label: 'Scheduler', icon: Clock },
  { to: '/compliance', label: 'Compliance', icon: FileLock2 },
  { to: '/conversations', label: 'Conversations', icon: MessagesSquare },
];

export function AppShell() {
  const { session, logout } = useAuth();
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-card md:flex">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <img src={suaMark} alt="" className="size-9 object-contain" />
          <div className="leading-tight">
            <div className="font-display text-base font-semibold">Sua</div>
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Operations</div>
          </div>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive ? 'bg-brand-soft text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )
              }
            >
              <Icon className="size-4" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t p-3">
          <div className="mb-2 px-2 text-sm">
            <div className="font-medium">{session?.fullName ?? 'Admin'}</div>
            <div className="text-xs text-muted-foreground">{session?.role}</div>
          </div>
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => logout()}>
            <LogOut className="size-4" /> Sign out
          </Button>
        </div>
      </aside>

      <main className="flex-1 overflow-x-hidden">
        {/* mobile top bar */}
        <div className="flex items-center justify-between border-b bg-card px-4 py-3 md:hidden">
          <span className="flex items-center gap-2 font-display font-semibold">
            <img src={suaMark} alt="" className="size-6 object-contain" /> Sua Ops
          </span>
          <Button variant="ghost" size="sm" onClick={() => logout()}>
            <LogOut className="size-4" />
          </Button>
        </div>
        <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
