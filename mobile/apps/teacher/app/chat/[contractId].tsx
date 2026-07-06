import { useState } from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  Button,
  Card,
  EmptyState,
  Field,
  Muted,
  Screen,
  colors,
  qk,
  useApi,
  useAuth,
  useMessages,
} from '@sua/mobile-core';

export default function Chat() {
  const { contractId } = useLocalSearchParams<{ contractId: string }>();
  const api = useApi();
  const qc = useQueryClient();
  const myId = useAuth((s) => s.session?.userId);
  const { data, isLoading } = useMessages(contractId);
  const [text, setText] = useState('');

  const send = useMutation({
    mutationFn: () => api.sendMessage(contractId, text),
    onSuccess: async () => {
      setText('');
      await qc.invalidateQueries({ queryKey: qk.messages(contractId) });
    },
  });

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: 'Conversation' }} />
      {isLoading && <Muted>Loading…</Muted>}
      {data && data.messages.length === 0 && <EmptyState text="No messages yet. Say hello 👋" />}
      {data?.messages.map((m) => {
        const mine = m.senderId === myId;
        return (
          <View key={m.id} style={{ alignItems: mine ? 'flex-end' : 'flex-start' }}>
            <Card>
              <Text style={{ color: colors.ink }}>{m.body}</Text>
            </Card>
          </View>
        );
      })}
      <Muted>Numbers and emails are hidden automatically to keep everyone safe.</Muted>
      <Field label="Message" value={text} onChangeText={setText} placeholder="Type a message…" />
      <Button title="Send" primary loading={send.isPending} disabled={!text} onPress={() => send.mutate()} />
    </Screen>
  );
}
