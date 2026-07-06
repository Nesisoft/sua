import { useState } from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Hero,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  money,
  qk,
  styles,
  useApi,
  usePayouts,
  useWallet,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

export default function Wallet() {
  const api = useApi();
  const qc = useQueryClient();
  const wallet = useWallet();
  const payouts = usePayouts();

  const [amount, setAmount] = useState('');
  const [momo, setMomo] = useState('');
  const [error, setError] = useState<string | null>(null);

  const payout = useMutation({
    mutationFn: () =>
      api.requestPayout({ amountMinor: Math.round(Number(amount) * 100), momoNumber: momo || undefined }),
    onSuccess: async () => {
      setAmount('');
      setError(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.wallet }),
        qc.invalidateQueries({ queryKey: qk.payouts }),
      ]);
    },
    onError: (err) => setError(messageOf(err)),
  });

  return (
    <Screen>
      <Hero
        label="Available balance"
        value={wallet.data ? money(wallet.data.balanceMinor, wallet.data.currency) : '—'}
        caption="Withdraw any time to MoMo"
      />

      <SectionTitle>Withdraw to MoMo</SectionTitle>
      <Card>
        <Field label="Amount (GH₵)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        <Field
          label="MoMo number (optional if saved)"
          value={momo}
          onChangeText={setMomo}
          keyboardType="phone-pad"
        />
        <Button
          title="Request payout"
          primary
          loading={payout.isPending}
          disabled={!amount}
          onPress={() => payout.mutate()}
        />
        <ErrorText>{error}</ErrorText>
      </Card>

      {payouts.data && payouts.data.length > 0 && (
        <>
          <SectionTitle>Payouts</SectionTitle>
          <Card>
            {payouts.data.map((p) => (
              <View key={p.id} style={styles.rowBetween}>
                <Text style={styles.body}>{money(p.amountMinor, p.currency)}</Text>
                <StatusBadge status={p.status} />
              </View>
            ))}
          </Card>
        </>
      )}

      <SectionTitle>Recent ledger</SectionTitle>
      {wallet.data && wallet.data.transactions.length > 0 ? (
        <Card>
          {wallet.data.transactions.slice(0, 15).map((t) => {
            const mine = t.entries.find((e) => e.accountType === 'teacher_wallet');
            return (
              <View key={t.id} style={styles.rowBetween}>
                <Muted>{t.description ?? t.reference}</Muted>
                <Text style={styles.body}>{mine ? money(mine.amountMinor, mine.currency) : ''}</Text>
              </View>
            );
          })}
        </Card>
      ) : (
        <EmptyState text="No wallet activity yet." />
      )}
    </Screen>
  );
}
