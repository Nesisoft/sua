import { Linking, Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, IconTile, Muted } from '../ui';
import { useToast } from '../ui/toast';
import { colors, styles as ui } from '../theme';
import { money } from '../utils/format';
import { useApi } from '../provider';
import { useMyEscrow } from '../query/hooks';
import { qk } from '../query/keys';
import { billingPrompt, type BillingPrompt } from './prompt';

export * from './prompt';

const TONE: Record<
  BillingPrompt['urgency'],
  { danger: boolean; icon: 'alert-octagon' | 'alert' | 'calendar-clock' }
> = {
  paused: { danger: true, icon: 'alert-octagon' },
  overdue: { danger: true, icon: 'alert' },
  unpaid_sessions: { danger: false, icon: 'alert' },
  due: { danger: false, icon: 'calendar-clock' },
};

/**
 * "You owe X by Y — pay now", on the screen the parent actually opens.
 *
 * Sua bills monthly in advance but nothing ever said so: funding sat behind
 * Wallet → a booking → its detail, and the only nudge was a notification. The
 * CTA funds the month directly rather than routing three screens deep, because
 * the whole problem was that the payment was hard to find.
 *
 * Renders nothing when everything is paid.
 */
export function PaymentDueCard({ onOpenDetail }: { onOpenDetail?: (contractId: string) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const escrow = useMyEscrow();
  const prompt = billingPrompt(escrow.data, money);

  const fund = useMutation({
    mutationFn: (contractId: string) => api.fundEscrow(contractId),
    onSuccess: async (res) => {
      // Money carried forward from lessons that never happened can cover the
      // whole month, in which case there is no checkout to open.
      if (res.settled || !res.authorizationUrl) {
        toast.success('Covered by your credit — nothing to pay this month.');
        await qc.invalidateQueries({ queryKey: qk.wallet });
        return;
      }
      toast.success(`Paying ${money(res.amountMinor)} — opening checkout…`);
      await Linking.openURL(res.authorizationUrl).catch(() =>
        toast.error('Could not open the payment page.'),
      );
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Could not start the payment.'),
  });

  if (!prompt) return null;
  const tone = TONE[prompt.urgency];

  return (
    <Card
      tone={tone.danger ? 'plain' : 'accent'}
      style={tone.danger ? { borderColor: colors.danger, borderWidth: 1 } : undefined}
      onPress={onOpenDetail ? () => onOpenDetail(prompt.item.contractId) : undefined}
    >
      <View style={{ gap: 12 }}>
        <View style={ui.row}>
          <IconTile icon={tone.icon} tone={tone.danger ? 'danger' : 'accent'} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[ui.h3, { color: tone.danger ? colors.danger : colors.warn }]}>{prompt.title}</Text>
            <Muted style={{ color: colors.inkSoft }}>{prompt.detail}</Muted>
            {prompt.item.teacherName ? (
              <Muted style={{ fontSize: 12 }}>with {prompt.item.teacherName}</Muted>
            ) : null}
          </View>
        </View>
        <Button
          title={`Pay ${money(prompt.item.dueMinor, prompt.item.currency)} now`}
          primary
          icon="cash-fast"
          loading={fund.isPending}
          onPress={() => fund.mutate(prompt.item.contractId)}
        />
        {prompt.alsoDue > 0 ? (
          <Muted style={{ fontSize: 12 }}>
            {prompt.alsoDue} other {prompt.alsoDue === 1 ? 'arrangement needs' : 'arrangements need'} paying ·{' '}
            {money(prompt.totalDueMinor)} in total
          </Muted>
        ) : null}
      </View>
    </Card>
  );
}
