import { router } from 'expo-router';
import { GreenHeader, InboxView, Screen } from '@sua/mobile-core';

export default function Inbox() {
  return (
    <Screen header={<GreenHeader title="Inbox" subtitle="Messages & alerts" />}>
      <InboxView
        counterpartLabel="Tutor"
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
