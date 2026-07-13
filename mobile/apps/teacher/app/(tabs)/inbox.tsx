import { router } from 'expo-router';
import { GreenHeader, InboxView, Screen } from '@sua/mobile-core';

export default function Inbox() {
  return (
    <Screen header={<GreenHeader title="Inbox" subtitle="Messages & alerts" />}>
      <InboxView
        counterpartLabel="Parent"
        onOpenConversation={(contractId) => router.push(`/chat/${contractId}`)}
        onOpenNotification={(n) => {
          if (n.template === 'review_received') router.push('/reviews');
          else if (n.template.startsWith('dispute_')) router.push('/disputes');
          // message + other alerts stay in the inbox; richer deep-links land in P4
        }}
      />
    </Screen>
  );
}
