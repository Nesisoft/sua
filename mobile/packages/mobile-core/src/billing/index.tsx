import { Linking, Text, View } from 'react-native';
import type { EscrowPaymentPart } from '@sua/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, IconTile, Muted } from '../ui';
import { useToast } from '../ui/toast';
import { colors, styles as ui } from '../theme';
import { money } from '../utils/format';
import { useApi } from '../provider';
import { useMyEscrow } from '../query/hooks';
import { qk } from '../query/keys';
import {
  billingPrompt,
  tutorBillingPrompt,
  type BillingPrompt,
  type TutorBillingPrompt,
} from './prompt';

export * from './prompt';

const TONE: Record<
  BillingPrompt['urgency'],
  { danger: boolean; icon: 'alert-octagon' | 'alert' | 'calendar-clock' | 'cash-clock' }
> = {
  paused: { danger: true, icon: 'alert-octagon' },
  next_unpaid: { danger: true, icon: 'calendar-clock' },
  overdue: { danger: true, icon: 'alert' },
  earlier_balance: { danger: true, icon: 'cash-clock' },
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
    // Always the month the prompt is about: an earlier month's balance, or the
    // month the next unpaid lesson falls in — which near a month's end is the
    // NEXT month, not this one.
    mutationFn: ({ contractId, period, part }: { contractId: string; period?: string; part?: EscrowPaymentPart }) =>
      api.fundEscrow(contractId, { ...(period ? { period } : {}), ...(part ? { part } : {}) }),
    onSuccess: async (res) => {
      // Money carried forward from lessons that never happened can cover the
      // whole month, in which case there is no checkout to open.
      if (res.settled || !res.authorizationUrl) {
        toast.success('Covered by your credit — nothing to pay.');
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
            {prompt.item.counterpartName ? (
              <Muted style={{ fontSize: 12 }}>with {prompt.item.counterpartName}</Muted>
            ) : null}
          </View>
        </View>
        <Button
          title={
            prompt.amountMinor <= 0
              ? 'Apply my credit'
              : prompt.rest
                ? `Pay the rest (${money(prompt.amountMinor, prompt.item.currency)})`
                : `Pay ${money(prompt.amountMinor, prompt.item.currency)} now`
          }
          primary
          icon="cash-fast"
          loading={fund.isPending && fund.variables?.part !== 'half'}
          disabled={fund.isPending}
          onPress={() =>
            fund.mutate({ contractId: prompt.item.contractId, period: prompt.period ?? prompt.item.period })
          }
        />
        {prompt.halfMinor ? (
          <View style={{ gap: 4 }}>
            <Button
              title={`Pay half now (${money(prompt.halfMinor, prompt.item.currency)})`}
              icon="circle-half-full"
              loading={fund.isPending && fund.variables?.part === 'half'}
              disabled={fund.isPending}
              onPress={() =>
                fund.mutate({
                  contractId: prompt.item.contractId,
                  period: prompt.period ?? prompt.item.period,
                  part: 'half',
                })
              }
            />
            <Muted style={{ fontSize: 12 }}>
              The rest is due 3 days before the first lesson the half doesn't cover.
            </Muted>
          </View>
        ) : null}
        {prompt.alsoDue > 0 ? (
          <Muted style={{ fontSize: 12 }}>
            {prompt.alsoDue} other {prompt.alsoDue === 1 ? 'payment' : 'payments'} due ·{' '}
            {money(prompt.totalDueMinor)} in total
          </Muted>
        ) : null}
      </View>
    </Card>
  );
}

const TUTOR_TONE: Record<
  TutorBillingPrompt['urgency'],
  { danger: boolean; icon: 'alert-octagon' | 'alert' | 'cash-clock' }
> = {
  paused: { danger: true, icon: 'alert-octagon' },
  next_unpaid: { danger: false, icon: 'alert' },
  unpaid_work: { danger: false, icon: 'cash-clock' },
};

/**
 * "Your next lesson with X isn't paid for yet" / "Lessons with X are off".
 *
 * Every lesson is paid for before it happens (decision 2026-11): one still
 * unpaid near its start is called off, so the tutor needs to know whether their
 * next lesson is going ahead before they set off.
 *
 * There is no CTA because there is nothing for them to pay. `onMessage` opens
 * the thread with the family, which is the only useful action; it is optional so
 * the card stays a plain statement where no route exists.
 *
 * Renders nothing when every arrangement is paid up.
 */
export function UnpaidWorkCard({
  onMessage,
}: {
  onMessage?: (contractId: string) => void;
}) {
  const escrow = useMyEscrow();
  const prompt = tutorBillingPrompt(escrow.data, money);
  if (!prompt) return null;
  const tone = TUTOR_TONE[prompt.urgency];

  return (
    <Card
      tone={tone.danger ? 'plain' : 'accent'}
      style={tone.danger ? { borderColor: colors.danger, borderWidth: 1 } : undefined}
    >
      <View style={{ gap: 12 }}>
        <View style={ui.row}>
          <IconTile icon={tone.icon} tone={tone.danger ? 'danger' : 'accent'} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[ui.h3, { color: tone.danger ? colors.danger : colors.warn }]}>{prompt.title}</Text>
            <Muted style={{ color: colors.inkSoft }}>{prompt.detail}</Muted>
          </View>
        </View>
        {onMessage ? (
          <Button
            title="Message the family"
            tone="ghost"
            icon="message-outline"
            onPress={() => onMessage(prompt.item.contractId)}
          />
        ) : null}
        {prompt.alsoAffected > 0 ? (
          <Muted style={{ fontSize: 12 }}>
            {prompt.alsoAffected} other {prompt.alsoAffected === 1 ? 'family needs' : 'families need'} a look too
            {prompt.totalUnpaidMinor > 0 ? ` · ${money(prompt.totalUnpaidMinor)} taught unpaid in total` : ''}
          </Muted>
        ) : null}
      </View>
    </Card>
  );
}
