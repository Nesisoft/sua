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
  useToast,
  useWallet,
} from '@sua/mobile-core';
import type { LedgerTransactionDto } from '@sua/shared';
import { messageOf } from '../../src/errors';

export default function Wallet() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const wallet = useWallet();
  const earnings = useEarnings();
  const pref = usePayoutPreference();

  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [momo, setMomo] = useState('');

  const balance = wallet.data ? money(wallet.data.balanceMinor, wallet.data.currency) : '—';

  const payout = useMutation({
    mutationFn: () =>
      api.requestPayout({ amountMinor: Math.round(Number(amount) * 100), momoNumber: momo || undefined }),
    onSuccess: async () => {
      toast.success(`${money(Math.round(Number(amount) * 100))} sent to MoMo`);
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
            <Button title="Withdraw to MoMo" tone="white" onPress={() => setOpen(true)} />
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
            <Muted>Available: {balance}</Muted>
            <Field label="Amount (GH₵)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" />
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
            <Button title="Withdraw" primary compact full={false} loading={payout.isPending} disabled={!amount} onPress={() => payout.mutate()} />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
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
