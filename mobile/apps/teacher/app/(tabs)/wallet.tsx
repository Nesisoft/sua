import { useState } from 'react';
import { Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Divider,
  EmptyState,
  Field,
  GreenHeader,
  IconTile,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  Toggle,
  colors,
  fonts,
  money,
  qk,
  styles,
  useApi,
  useEarnings,
  usePayoutPreference,
  usePayouts,
  useToast,
  useWallet,
} from '@sua/mobile-core';
import type { LedgerTransactionDto, PayoutDto } from '@sua/shared';
import { messageOf } from '../../src/errors';

export default function Wallet() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const wallet = useWallet();
  const earnings = useEarnings();
  const pref = usePayoutPreference();
  const payouts = usePayouts();

  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [momo, setMomo] = useState('');

  // What the server will actually let them take. Showing the raw ledger balance
  // offers money that is already on its way to MoMo, and the withdrawal is then
  // refused with a bare "Insufficient wallet balance".
  const currency = wallet.data?.currency;
  const availableMinor = wallet.data?.availableMinor ?? 0;
  const pendingMinor = wallet.data?.pendingPayoutMinor ?? 0;
  const balance = wallet.data ? money(availableMinor, currency) : '—';
  const requestedMinor = Math.round(Number(amount) * 100);
  const overAvailable = Number.isFinite(requestedMinor) && requestedMinor > availableMinor;

  const payout = useMutation({
    mutationFn: () =>
      api.requestPayout({ amountMinor: Math.round(Number(amount) * 100), momoNumber: momo || undefined }),
    onSuccess: async (res) => {
      // Deliberately NOT "sent". A Ghana MoMo transfer is reported `pending` by
      // the gateway and the row sits in `requested`/`processing` until it
      // resolves — telling a tutor their money has arrived when it has not is
      // how they conclude Sua lost it. A request still `requested` is waiting
      // for Sua to check it (automatic payouts are off) — say so, not "shortly".
      toast.success(
        res.status === 'requested'
          ? 'Withdrawal requested — Sua checks it before sending it to your MoMo'
          : 'Withdrawal requested — we’ll send it to your MoMo shortly',
      );
      setOpen(false);
      setAmount('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.wallet }),
        qc.invalidateQueries({ queryKey: qk.payouts }),
      ]);
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  const autoWithdraw = useMutation({
    mutationFn: (next: boolean) => api.updatePayoutPreference({ autoWithdraw: next }),
    onSuccess: async (_d, next) => {
      toast.show(next ? 'Auto-withdraw turned on' : 'Auto-withdraw turned off');
      await qc.invalidateQueries({ queryKey: qk.payoutPreference });
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  if (wallet.isLoading) return <Screen><Loading text="Loading wallet…" /></Screen>;

  const txns = wallet.data?.transactions ?? [];

  return (
    <Screen
      header={
        <GreenHeader title="Wallet">
          <View style={ui.balanceCard}>
            <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: fonts.medium, fontSize: 13 }}>
              Available to withdraw
            </Text>
            <Text style={{ color: colors.brandInk, fontFamily: fonts.display, fontSize: 38, letterSpacing: -0.8 }}>
              {balance}
            </Text>
            {pendingMinor > 0 && (
              <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: fonts.medium, fontSize: 13 }}>
                {money(pendingMinor, currency)}{' '}
                {wallet.data?.withdrawalsUnderReview ? 'set aside for your withdrawal' : 'on its way to your MoMo'}
              </Text>
            )}
            {/* Never a reason — that is internal. Only what it means for them. */}
            {wallet.data?.withdrawalsUnderReview && (
              <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: fonts.medium, fontSize: 13 }}>
                Sua is checking withdrawals before they are sent right now. Yours is set aside and safe.
              </Text>
            )}
            <Button
              title="Withdraw to MoMo"
              tone="white"
              disabled={availableMinor <= 0}
              onPress={() => {
                setAmount(String(availableMinor / 100));
                setOpen(true);
              }}
            />
          </View>
        </GreenHeader>
      }
    >
      {/* earnings pipeline — what's coming in, separate from the withdrawable balance */}
      {earnings.data && (
        <Card style={{ gap: 12 }}>
          <View style={styles.row}>
            <IconTile icon="trending-up" tone="brandSoft" />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={styles.h3}>Coming in</Text>
              <Muted>Earnings on the way — not yet withdrawable</Muted>
            </View>
          </View>
          {earnings.data.inFlightMinor + earnings.data.upcomingMinor + earnings.data.thisMonthProjectedMinor === 0 ? (
            <Muted>Nothing in your pipeline yet — this fills up as you get booked.</Muted>
          ) : (
            <>
              <PipelineRow label="In progress" hint="Delivered — awaiting release" value={earnings.data.inFlightMinor} currency={earnings.data.currency} />
              <PipelineRow label="Upcoming" hint="Scheduled sessions" value={earnings.data.upcomingMinor} currency={earnings.data.currency} />
              <Divider />
              <View style={styles.rowBetween}>
                <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.ink }}>This month</Text>
                <Text style={{ fontFamily: fonts.bold, fontSize: 17, color: colors.brand }}>
                  {money(earnings.data.thisMonthProjectedMinor, earnings.data.currency)}
                </Text>
              </View>
              {earnings.data.escrowSecuredMinor > 0 && (
                <Muted>≈ {money(earnings.data.escrowSecuredMinor, earnings.data.currency)} already secured in escrow.</Muted>
              )}
            </>
          )}
        </Card>
      )}

      {/* auto-withdraw */}
      <Card>
        <View style={styles.row}>
          <IconTile icon="cog-sync" tone="accent" />
          <View style={{ flex: 1, gap: 1 }}>
            <Text style={styles.h3}>Auto-withdraw {pref.data?.autoWithdraw ? 'on' : 'off'}</Text>
            <Muted>
              {pref.data?.autoWithdraw
                ? `Sends to MoMo when your balance tops ${money(pref.data.thresholdMinor)}`
                : 'Automatically cash out above a threshold'}
            </Muted>
          </View>
          <Toggle
            value={!!pref.data?.autoWithdraw}
            onValueChange={(v) => autoWithdraw.mutate(v)}
          />
        </View>
      </Card>

      {/* withdrawals — a request is not an arrival, so its state has to be visible */}
      <SectionTitle>Withdrawals</SectionTitle>
      {(payouts.data ?? []).length === 0 ? (
        <Card>
          <Muted>No withdrawals yet. What you take out shows up here with its status.</Muted>
        </Card>
      ) : (
        <Card style={{ gap: 12 }}>
          {(payouts.data ?? []).map((p, i) => (
            <View key={p.id} style={{ gap: 12 }}>
              {i > 0 && <Divider />}
              <PayoutRow payout={p} />
            </View>
          ))}
        </Card>
      )}

      <SectionTitle>Earnings</SectionTitle>
      {txns.length > 0 ? (
        txns.slice(0, 20).map((t) => <LedgerRow key={t.id} t={t} />)
      ) : (
        <EmptyState icon="cash-multiple" text="No wallet activity yet. Earnings appear after your first verified session." />
      )}

      <Portal>
        <Dialog visible={open} onDismiss={() => setOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Withdraw to MoMo</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Muted>
              Available: {balance}
              {pendingMinor > 0 ? ` · ${money(pendingMinor, currency)} already on its way` : ''}
            </Muted>
            <Field label="Amount (GH₵)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" />
            {overAvailable && (
              <Muted style={{ color: colors.danger }}>
                That is more than you can withdraw right now.
              </Muted>
            )}
            <Field
              label="MoMo number (optional if saved)"
              value={momo}
              onChangeText={setMomo}
              keyboardType="phone-pad"
              placeholder="024 123 4567"
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setOpen(false)} />
            <Button
              title="Withdraw"
              primary
              compact
              full={false}
              loading={payout.isPending}
              disabled={!amount || requestedMinor <= 0 || overAvailable}
              onPress={() => payout.mutate()}
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}

/**
 * One withdrawal and where it actually is.
 *
 * `requested`/`processing` are the normal states for a Ghana MoMo transfer for
 * some minutes — the tutor needs to see that rather than conclude nothing
 * happened. `failed` is the one that needs an action, so it says so.
 */
function PayoutRow({ payout }: { payout: PayoutDto }) {
  const done = payout.status === 'paid';
  const failed = payout.status === 'failed';
  const cancelled = payout.status === 'cancelled';
  // Asked for, not yet sent: Sua checks it first (automatic payouts are off).
  const checking = payout.status === 'requested';
  const tone = failed ? 'danger' : done ? 'brandSoft' : cancelled ? 'brandSoft' : 'accent';
  const icon = failed
    ? 'alert-circle-outline'
    : done
      ? 'check-circle-outline'
      : cancelled
        ? 'close-circle-outline'
        : 'progress-clock';
  const label = failed
    ? 'Failed — we’re on it'
    : done
      ? 'Sent to your MoMo'
      : cancelled
        ? 'Cancelled — the money is back in your balance'
        : checking
          ? 'Being checked by Sua'
          : payout.paidByHand
            ? 'Being sent by Sua'
            : 'On its way to your MoMo';
  const when = new Date(payout.completedAt ?? payout.requestedAt).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
  return (
    <View style={styles.row}>
      <IconTile icon={icon} tone={tone} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={styles.h3}>{money(payout.amountMinor, payout.currency)}</Text>
        <Muted>
          {label} · {when}
        </Muted>
      </View>
    </View>
  );
}

function PipelineRow({ label, hint, value, currency }: { label: string; hint: string; value: number; currency: string }) {
  return (
    <View style={styles.rowBetween}>
      <View style={{ gap: 1 }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 14, color: colors.ink }}>{label}</Text>
        <Muted style={{ fontSize: 12 }}>{hint}</Muted>
      </View>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.ink }}>{money(value, currency)}</Text>
    </View>
  );
}

function LedgerRow({ t }: { t: LedgerTransactionDto }) {
  const mine = t.entries.find((e) => e.accountType === 'teacher_wallet');
  const amt = mine?.amountMinor ?? 0;
  const credit = amt >= 0;
  return (
    <Card>
      <View style={styles.row}>
        <IconTile icon={credit ? 'arrow-bottom-left' : 'arrow-top-right'} tone={credit ? 'brandSoft' : 'danger'} />
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={styles.h3}>{t.description ?? t.reference}</Text>
          <Muted>{new Date(t.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</Muted>
        </View>
        <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: credit ? colors.brand : colors.warn }}>
          {credit ? '+' : '−'}
          {money(Math.abs(amt))}
        </Text>
      </View>
    </Card>
  );
}

const ui = {
  balanceCard: {
    flex: 1, // fill the header row's width (the card is its only child)
    alignSelf: 'stretch',
    marginTop: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 18,
    padding: 18,
    gap: 10,
  },
} as const;
