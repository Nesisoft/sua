import { router, useLocalSearchParams } from 'expo-router';
import { GreenHeader, InboxView, Screen, notificationHref } from '@sua/mobile-core';

export default function Inbox() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return (
    <Screen header={<GreenHeader title="Inbox" subtitle="Messages & alerts" />}>
      <InboxView
        counterpartLabel="Parent"
        initialTab={tab === 'alerts' ? 'alerts' : 'messages'}
        onOpenConversation={(contractId) => router.push(`/chat/${contractId}`)}
        // One table for the inbox and a tapped push, so the two open the same
        // screen. Nothing better than the inbox (null) leaves the user here.
        onOpenNotification={(n) => {
          const href = notificationHref('teacher', n.template, n.payload);
          if (href) router.push(href);
        }}
      />
    </Screen>
  );
}
