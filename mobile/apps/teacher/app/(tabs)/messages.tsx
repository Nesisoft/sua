import { Link } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import {
  Card,
  EmptyState,
  Muted,
  Screen,
  styles,
  useConversations,
} from '@sua/mobile-core';

export default function Messages() {
  const { data, isLoading, isError } = useConversations();

  if (isLoading) return <Screen><Muted>Loading…</Muted></Screen>;
  if (isError) return <Screen><EmptyState text="Couldn’t load conversations." /></Screen>;
  if (!data || data.length === 0) return <Screen><EmptyState text="No conversations yet." /></Screen>;

  return (
    <Screen>
      {data.map((c) => (
        <Link key={c.id} href={`/chat/${c.contractId}`} asChild>
          <Pressable>
            <Card>
              <View style={styles.rowBetween}>
                <Text style={styles.body}>Contract {c.contractId.slice(0, 8)}</Text>
                {c.unreadCount > 0 && <Text style={{ color: '#0F6B4F' }}>● {c.unreadCount}</Text>}
              </View>
              <Muted>{c.lastMessage ? c.lastMessage.body : 'No messages yet'}</Muted>
            </Card>
          </Pressable>
        </Link>
      ))}
    </Screen>
  );
}
