import { router, useLocalSearchParams } from 'expo-router';
import { GreenHeader, InboxView, Screen } from '@sua/mobile-core';

export default function Inbox() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return (
    <Screen header={<GreenHeader title="Inbox" subtitle="Messages & alerts" />}>
      <InboxView
        counterpartLabel="Tutor"
        initialTab={tab === 'alerts' ? 'alerts' : 'messages'}
        onOpenConversation={(contractId) => router.push(`/chat/${contractId}`)}
        onOpenNotification={(n) => {
          const p = (n.payload ?? {}) as Record<string, unknown>;
          const sessionId = typeof p.sessionId === 'string' ? p.sessionId : undefined;
          const contractId = typeof p.contractId === 'string' ? p.contractId : undefined;
          if (n.template === 'welfare_report_resolved') router.push('/welfare-reports');
          else if (n.template === 'message_received' && contractId) router.push(`/chat/${contractId}`);
          else if (n.template === 'progress_summary_ready') router.push('/progress');
          else if (n.template.startsWith('dispute_')) router.push('/disputes');
          else if (n.template.startsWith('refund_')) router.push('/refunds');
          // Paused or ended arrangements: the Wallet list marks them and opens the
          // one screen carrying the actions (pay the month, or end and be refunded).
          else if (n.template === 'sessions_resumed') router.push('/sessions');
          else if (
            n.template === 'sessions_paused_safeguarding' ||
            n.template === 'contract_ended_safeguarding' ||
            n.template === 'sessions_paused_unpaid' ||
            n.template === 'escrow_funding_due' ||
            n.template === 'escrow_overdue'
          )
            router.push('/wallet');
          else if ((n.template === 'amendment_proposed' || n.template === 'contract_cancelled') && contractId)
            router.push(`/amendments/${contractId}`);
          // The pin is a CONTRACT fact, so the session screen is not where this
          // gets fixed — send them to the picker. Only reachable now that the
          // payload carries a contractId; before it fell through to the session.
          else if (n.template === 'lesson_location_needed' && contractId)
            router.push(`/lesson-location/${contractId}`);
          else if (sessionId) router.push(`/session/${sessionId}`);
          // amendment_responded carries no contractId — stays in the inbox.
        }}
      />
    </Screen>
  );
}
