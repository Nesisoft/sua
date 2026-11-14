import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins, Pause, Play, RotateCw, Undo2, XCircle } from 'lucide-react';
import type { AdminPayoutDto } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { dateTime, humanize, money } from '@/lib/format';
import { EmptyState, ErrorState, Loading, PageHeader, Stat } from '@/components/common';
import { toast } from '@/components/ui/sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/**
 * The network the money goes out on. An operator sends a hand payment on this
 * network, so it has to read the way the networks name themselves.
 */
const CHANNEL_LABEL: Record<AdminPayoutDto['channel'], string> = {
  mtn_momo: 'MTN MoMo',
  telecel_cash: 'Telecel Cash',
  airteltigo_money: 'AirtelTigo Money',
  card: 'Card',
  bank: 'Bank',
  wallet: 'Wallet',
};

/** A payout claimed for a hand payment: nothing automatic will touch it. */
const isClaimed = (p: AdminPayoutDto) => p.status === 'processing' && p.paidByHand === true;

/** The steps of paying a withdrawal by hand, in one dialog. */
type HandStep = { payout: AdminPayoutDto; step: 'confirm' | 'record' };

export function Payouts() {
  const api = useApi();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  const [switchOpen, setSwitchOpen] = useState(false);
  const [switchText, setSwitchText] = useState('');
  const [hand, setHand] = useState<HandStep | null>(null);
  const [providerRef, setProviderRef] = useState('');
  const [handNote, setHandNote] = useState('');
  const [cancelling, setCancelling] = useState<AdminPayoutDto | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const control = useQuery({ queryKey: ['admin', 'payouts', 'control'], queryFn: () => api.payoutControl() });
  const awaiting = useQuery({ queryKey: ['admin', 'payouts', 'awaiting'], queryFn: () => api.listAwaitingPayouts() });
  const failed = useQuery({ queryKey: ['admin', 'payouts', 'failed'], queryFn: () => api.listFailedPayouts() });

  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });

  const queue = awaiting.data ?? [];
  const attention = failed.data ?? [];
  const stuck = attention.reduce((sum, p) => sum + p.amountMinor, 0);
  const waiting = queue.reduce((sum, p) => sum + p.amountMinor, 0);
  const automatic = control.data?.automatic;

  async function run<T>(fn: () => Promise<T>, done: string): Promise<T | null> {
    setBusy(true);
    try {
      const out = await fn();
      toast.success(done);
      return out;
    } catch (err) {
      toast.error(messageOf(err));
      return null;
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  async function retry(id: string) {
    setRetrying(id);
    try {
      const result = await api.retryPayout(id);
      toast.success(result.status === 'paid' ? 'Payout cleared' : `Retry queued (${humanize(result.status)})`);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setRetrying(null);
      await refresh();
    }
  }

  function openHand(p: AdminPayoutDto) {
    setProviderRef('');
    setHandNote('');
    setHand({ payout: p, step: isClaimed(p) ? 'record' : 'confirm' });
  }

  async function claim() {
    if (!hand) return;
    const claimed = await run(() => api.claimPayoutForHandPayment(hand.payout.id), 'Taken out of automatic sending');
    // On a refusal (the gateway may still be sending it) the dialog closes: the
    // toast says why, and nothing about the payout has changed.
    setHand(claimed ? { payout: claimed, step: 'record' } : null);
  }

  async function record() {
    if (!hand) return;
    const id = hand.payout.id;
    setHand(null);
    await run(
      () => api.markPayoutPaidByHand(id, { providerRef: providerRef.trim(), note: handNote.trim() || undefined }),
      'Payment recorded — the tutor has been told',
    );
  }

  const actions = (p: AdminPayoutDto, withRetry: boolean) => (
    <div className="flex flex-wrap justify-end gap-2">
      {isClaimed(p) ? (
        <>
          <Button size="sm" disabled={busy} onClick={() => openHand(p)}>
            <HandCoins className="size-4" /> Record payment
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void run(() => api.releaseHandPayment(p.id), 'Given back to automatic payouts')}
          >
            <Undo2 className="size-4" /> Give back
          </Button>
        </>
      ) : (
        <>
          {withRetry && (
            <Button variant="outline" size="sm" disabled={retrying === p.id || busy} onClick={() => retry(p.id)}>
              <RotateCw className="size-4" /> {retrying === p.id ? 'Retrying…' : 'Retry'}
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => openHand(p)}>
            <HandCoins className="size-4" /> Pay by hand
          </Button>
        </>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive"
        disabled={busy}
        onClick={() => {
          setCancelReason('');
          setCancelling(p);
        }}
      >
        <XCircle className="size-4" /> Cancel
      </Button>
    </div>
  );

  const table = (rows: AdminPayoutDto[], withRetry: boolean) => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Tutor</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          <TableHead>MoMo</TableHead>
          <TableHead>State</TableHead>
          <TableHead>Requested</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((p) => (
          <TableRow key={p.id}>
            <TableCell>
              <div className="font-medium">{p.teacherName ?? 'Unnamed tutor'}</div>
              {p.isAuto && <Badge variant="secondary">auto-withdraw</Badge>}
            </TableCell>
            <TableCell className="text-right font-medium">{money(p.amountMinor, p.currency)}</TableCell>
            <TableCell>
              <div>{p.momoNumber}</div>
              <div className="text-xs text-muted-foreground">{CHANNEL_LABEL[p.channel]}</div>
            </TableCell>
            <TableCell className="max-w-[16rem]">
              {isClaimed(p) ? (
                <Badge>Being paid by hand</Badge>
              ) : p.status === 'requested' ? (
                <Badge variant="secondary">Queued — nothing sent</Badge>
              ) : (
                <>
                  <Badge variant={p.status === 'failed' ? 'destructive' : 'secondary'}>{humanize(p.status)}</Badge>
                  <div className="mt-1 truncate text-xs text-muted-foreground" title={p.lastError ?? ''}>
                    {p.attemptCount} attempt{p.attemptCount === 1 ? '' : 's'}
                    {p.lastError ? ` · ${p.lastError}` : ''}
                  </div>
                </>
              )}
            </TableCell>
            <TableCell className="text-muted-foreground">{dateTime(p.requestedAt)}</TableCell>
            <TableCell className="text-right">{actions(p, withRetry)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <>
      <PageHeader
        title="Payouts"
        description="Tutor withdrawals that need a person. Switch automatic sending off to check withdrawals before they go out, pay any of them by hand from the company mobile money number, or cancel one an investigation says not to pay."
      />

      <Card className={automatic === false ? 'mb-6 border-amber-500/60' : 'mb-6'}>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1.5">
            <CardTitle>
              {control.isLoading
                ? 'Checking…'
                : control.isError
                  ? 'Could not load the payout setting'
                  : automatic
                    ? 'Automatic payouts are on'
                    : 'Automatic payouts are off'}
            </CardTitle>
            <CardDescription>
              {control.data && !automatic ? (
                <>
                  Switched off {control.data.since ? dateTime(control.data.since) : ''}
                  {control.data.byName ? ` by ${control.data.byName}` : ''}
                  {control.data.reason ? ` — “${control.data.reason}”` : ''}. Tutors can still ask to withdraw:
                  each request waits below until someone pays it by hand, cancels it, or switches payouts back on.
                </>
              ) : (
                <>Withdrawals are sent through the payment gateway as soon as a tutor asks.</>
              )}
            </CardDescription>
          </div>
          {control.data && (
            <Button
              variant={automatic ? 'outline' : 'default'}
              disabled={busy}
              onClick={() => {
                setSwitchText('');
                setSwitchOpen(true);
              }}
            >
              {automatic ? <Pause className="size-4" /> : <Play className="size-4" />}
              {automatic ? 'Switch off' : 'Switch back on'}
            </Button>
          )}
        </CardHeader>
      </Card>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Waiting to be paid" value={queue.length || '—'} hint={queue.length ? money(waiting) : undefined} />
        <Stat label="Needs attention" value={attention.length || '—'} />
        <Stat label="Amount stuck" value={attention.length ? money(stuck) : '—'} hint="Failed or in flight for hours" />
      </div>

      <h2 className="mb-2 text-lg font-semibold">Waiting to be paid</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Withdrawals asked for while automatic payouts are off, and ones taken over to be paid by hand.
      </p>
      {awaiting.isLoading ? (
        <Loading label="Loading the queue…" />
      ) : awaiting.isError ? (
        <ErrorState>Couldn’t load the withdrawals waiting to be paid.</ErrorState>
      ) : queue.length === 0 ? (
        <EmptyState>Nothing is waiting.</EmptyState>
      ) : (
        <Card className="mb-8">
          <CardContent className="p-0">{table(queue, false)}</CardContent>
        </Card>
      )}

      <h2 className="mb-2 mt-8 text-lg font-semibold">Needs attention</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Failed transfers, and transfers still in flight at the gateway hours after they were requested. Retry checks
        with the gateway first, so it never sends the same withdrawal twice.
      </p>
      {failed.isLoading ? (
        <Loading label="Loading the payout queue…" />
      ) : failed.isError ? (
        <ErrorState>Couldn’t load the payout fallback queue.</ErrorState>
      ) : attention.length === 0 ? (
        <EmptyState>Nothing needs attention — every payout has settled.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0">{table(attention, true)}</CardContent>
        </Card>
      )}

      {/* Switch automatic payouts off / on */}
      <Dialog open={switchOpen} onOpenChange={setSwitchOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{automatic ? 'Switch automatic payouts off' : 'Switch automatic payouts back on'}</DialogTitle>
            <DialogDescription>
              {automatic ? (
                <>
                  Nothing will be sent automatically until someone switches it back on. Tutors can still ask to
                  withdraw; their money is set aside and each request waits here. Transfers already on their way are
                  still recorded. Every admin is told, with your reason.
                </>
              ) : (
                <>
                  Withdrawals waiting here go out on the next hourly sweep, or straight away if you run{' '}
                  <Link to="/scheduler" className="underline">Auto-payouts</Link> on the Scheduler page. Ones being
                  paid by hand stay with whoever took them over.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="switch-text">{automatic ? 'Why are you switching it off?' : 'Note (optional)'}</Label>
            <Input
              id="switch-text"
              value={switchText}
              maxLength={500}
              placeholder={automatic ? 'e.g. Checking a batch of withdrawals to new MoMo numbers' : 'e.g. Batch checked'}
              onChange={(e) => setSwitchText(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSwitchOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant={automatic ? 'destructive' : 'default'}
              disabled={busy || (automatic === true && switchText.trim().length < 10)}
              onClick={() => {
                setSwitchOpen(false);
                const text = switchText.trim();
                void run(
                  () =>
                    automatic ? api.pausePayouts({ reason: text }) : api.resumePayouts(text ? { note: text } : {}),
                  automatic ? 'Automatic payouts switched off' : 'Automatic payouts switched back on',
                );
              }}
            >
              {automatic ? 'Switch off' : 'Switch back on'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pay by hand: take it over, send the money, record it */}
      <Dialog open={hand !== null} onOpenChange={(o) => !o && setHand(null)}>
        <DialogContent>
          {hand?.step === 'confirm' ? (
            <>
              <DialogHeader>
                <DialogTitle>Pay {hand.payout.teacherName ?? 'this tutor'} by hand</DialogTitle>
                <DialogDescription>
                  First this takes the withdrawal out of automatic sending and checks the payment gateway has nothing
                  on its way for it — so it cannot be paid twice. Only then send the money.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setHand(null)} disabled={busy}>
                  Cancel
                </Button>
                <Button disabled={busy} onClick={() => void claim()}>
                  Take it over
                </Button>
              </DialogFooter>
            </>
          ) : hand ? (
            <>
              <DialogHeader>
                <DialogTitle>Send, then record the payment</DialogTitle>
                <DialogDescription>
                  From the company mobile money number, send{' '}
                  <strong>{money(hand.payout.amountMinor, hand.payout.currency)}</strong> to{' '}
                  <strong>{hand.payout.momoNumber}</strong> ({CHANNEL_LABEL[hand.payout.channel]}
                  {hand.payout.teacherName ? `, ${hand.payout.teacherName}` : ''}). Then enter the transaction ID
                  from the confirmation message. You can close this and come back — it stays taken over.
                </DialogDescription>
                <p className="text-xs text-muted-foreground">
                  It is booked as Sua’s own money: the tutor’s share at the gateway becomes Sua’s. When you move that
                  cash back from the gateway to the company account, record it on Reconciliation as “Took money out”.
                </p>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="hand-ref">Mobile money transaction ID</Label>
                  <Input
                    id="hand-ref"
                    value={providerRef}
                    maxLength={120}
                    placeholder="e.g. 52114786321"
                    onChange={(e) => setProviderRef(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="hand-note">Note (optional)</Label>
                  <Input
                    id="hand-note"
                    value={handNote}
                    maxLength={500}
                    onChange={(e) => setHandNote(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setHand(null)} disabled={busy}>
                  Not yet
                </Button>
                <Button disabled={busy || providerRef.trim().length < 3} onClick={() => void record()}>
                  Record payment
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Cancel after an investigation */}
      <Dialog open={cancelling !== null} onOpenChange={(o) => !o && setCancelling(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Cancel this {cancelling ? money(cancelling.amountMinor, cancelling.currency) : ''} withdrawal
            </DialogTitle>
            <DialogDescription>
              The money goes back to {cancelling?.teacherName ?? 'the tutor'}'s available balance and they are told it
              was cancelled — but never why. Your reason is kept in the audit log only.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">Why should it not be paid?</Label>
            <Input
              id="cancel-reason"
              value={cancelReason}
              maxLength={500}
              placeholder="e.g. The MoMo number belongs to someone else"
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCancelling(null)} disabled={busy}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={busy || cancelReason.trim().length < 10}
              onClick={() => {
                const p = cancelling;
                if (!p) return;
                setCancelling(null);
                void run(() => api.cancelPayout(p.id, { reason: cancelReason.trim() }), 'Withdrawal cancelled');
              }}
            >
              Cancel withdrawal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
