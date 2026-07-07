import { router } from 'expo-router';
import {
  Badge,
  Card,
  EmptyState,
  GreenHeader,
  ListRow,
  Loading,
  Screen,
  useConversations,
} from '@sua/mobile-core';

export default function Messages() {
  const { data, isLoading, isError } = useConversations();

  return (
    <Screen header={<GreenHeader title="Messages" onBack={() => router.back()} compact />}>
      {isLoading && <Loading />}
      {isError && <EmptyState icon="message-alert-outline" text="Couldn’t load conversations." />}
      {data && data.length === 0 && <EmptyState icon="message-outline" text="No conversations yet. They start once you’re matched with a family." />}
      {data?.map((c) => (
        <Card key={c.id} onPress={() => router.push(`/chat/${c.contractId}`)}>
          <ListRow
            icon="account-outline"
            iconTone="brandSoft"
            title="Parent"
            subtitle={c.lastMessage ? c.lastMessage.body : 'No messages yet'}
            right={c.unreadCount > 0 ? <Badge label={String(c.unreadCount)} tone="brand" /> : undefined}
            onPress={() => router.push(`/chat/${c.contractId}`)}
          />
        </Card>
      ))}
    </Screen>
  );
}
