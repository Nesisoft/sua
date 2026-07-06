import { Link } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import {
  Card,
  EmptyState,
  Muted,
  Screen,
  StatusBadge,
  shortDateTime,
  styles,
  useSessions,
} from '@sua/mobile-core';

export default function Sessions() {
  const { data, isLoading, isError } = useSessions();

  if (isLoading) return <Screen><Muted>Loading sessions…</Muted></Screen>;
  if (isError) return <Screen><EmptyState text="Couldn’t load sessions." /></Screen>;
  if (!data || data.length === 0) return <Screen><EmptyState text="No sessions yet." /></Screen>;

  return (
    <Screen>
      {data.map((s) => (
        <Link key={s.id} href={`/session/${s.id}`} asChild>
          <Pressable>
            <Card>
              <View style={styles.rowBetween}>
                <Text style={styles.body}>{shortDateTime(s.scheduledStart)}</Text>
                <StatusBadge status={s.status} />
              </View>
              <Muted>{s.mode === 'virtual' ? 'Virtual session' : 'In-person session'}</Muted>
            </Card>
          </Pressable>
        </Link>
      ))}
    </Screen>
  );
}
