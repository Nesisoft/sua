import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { TextInput as PaperTextInput, TouchableRipple } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import {
  AlertNote,
  EmptyState,
  GreenHeader,
  Icon,
  Loading,
  colors,
  fonts,
  qk,
  radius,
  useApi,
  useAuth,
  useMessages,
} from '@sua/mobile-core';

export default function Chat() {
  const { contractId } = useLocalSearchParams<{ contractId: string }>();
  const api = useApi();
  const qc = useQueryClient();
  const myId = useAuth((s) => s.session?.userId);
  const insets = useSafeAreaInsets();
  const { data, isLoading } = useMessages(contractId);
  const [text, setText] = useState('');

  // Opening the thread clears its unread count (drives the Inbox tab badge).
  useEffect(() => {
    if (!contractId) return;
    void api
      .markMessagesRead(contractId)
      .then(() => qc.invalidateQueries({ queryKey: qk.conversations }))
      .catch(() => {});
  }, [api, qc, contractId]);

  const send = useMutation({
    mutationFn: () => api.sendMessage(contractId, text),
    onSuccess: async () => {
      setText('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.messages(contractId) }),
        qc.invalidateQueries({ queryKey: qk.conversations }),
      ]);
    },
  });

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <GreenHeader title="Conversation" subtitle="Parent" onBack={() => router.back()} compact />

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 96, gap: 10 }} showsVerticalScrollIndicator={false}>
        <AlertNote tone="info" icon="shield-check">Numbers and emails are hidden automatically to keep everyone safe.</AlertNote>
        {isLoading && <Loading />}
        {data && data.messages.length === 0 && <EmptyState icon="message-outline" text="No messages yet. Say hello 👋" />}
        {data?.messages.map((m) => {
          const mine = m.senderId === myId;
          return (
            <View key={m.id} style={{ alignItems: mine ? 'flex-end' : 'flex-start' }}>
              <View
                style={{
                  maxWidth: '82%',
                  backgroundColor: mine ? colors.brand : colors.card,
                  borderWidth: mine ? 0 : 1,
                  borderColor: colors.border,
                  borderRadius: 18,
                  borderBottomRightRadius: mine ? 4 : 18,
                  borderBottomLeftRadius: mine ? 18 : 4,
                  paddingVertical: 10,
                  paddingHorizontal: 14,
                }}
              >
                <Text style={{ color: mine ? colors.brandInk : colors.ink, fontFamily: fonts.body, fontSize: 15, lineHeight: 21 }}>
                  {m.body}
                </Text>
              </View>
              <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 11, marginTop: 3, marginHorizontal: 4 }}>
                {new Date(m.createdAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
              </Text>
            </View>
          );
        })}
      </ScrollView>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12 + insets.bottom, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card }}>
          <PaperTextInput
            mode="outlined"
            dense
            value={text}
            onChangeText={setText}
            placeholder="Type a message…"
            placeholderTextColor={colors.muted}
            textColor={colors.ink}
            outlineColor={colors.border}
            activeOutlineColor={colors.brand}
            outlineStyle={{ borderRadius: radius.pill, borderWidth: 1.5 }}
            style={{ flex: 1, backgroundColor: colors.bg, fontSize: 15 }}
            contentStyle={{ fontFamily: fonts.body }}
            onSubmitEditing={() => text && send.mutate()}
          />
          <TouchableRipple
            onPress={() => text && send.mutate()}
            disabled={!text || send.isPending}
            style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: text ? colors.brand : colors.sand, alignItems: 'center', justifyContent: 'center' }}
            borderless
          >
            <Icon name="send" size={20} color={text ? colors.brandInk : colors.faint} />
          </TouchableRipple>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
