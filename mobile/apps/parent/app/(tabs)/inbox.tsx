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
          if (n.template === 'progress_summary_ready') router.push('/progress');
          else if (n.template.startsWith('dispute_')) router.push('/disputes');
          // message + other alerts stay in the inbox; richer deep-links land in P4
        }}
      />
    </Screen>
  );
}
