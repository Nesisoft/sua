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
          if (n.template === 'message_received' && contractId) router.push(`/chat/${contractId}`);
          else if (n.template === 'progress_summary_ready') router.push('/progress');
          else if (n.template.startsWith('dispute_')) router.push('/disputes');
          else if (sessionId) router.push(`/session/${sessionId}`);
          // amendment_*/contract_cancelled: reached via Wallet → booking detail (no booking id in payload)
        }}
      />
    </Screen>
  );
}
