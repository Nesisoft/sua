import { useState } from 'react';
import { Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { NotificationDto } from '@sua/shared';
import { useApi } from '../provider';
import { useConversations, useNotifications } from '../query/hooks';
import { qk } from '../query/keys';
import { Avatar, Badge, Card, EmptyState, IconTile, Loading, Muted, Segmented } from '../ui';
import { colors, styles } from '../theme';
import { templateMeta } from './templates';


/**
 * Unified inbox: one place for masked conversations + activity alerts, toggled
 * by a Segmented control. Navigation is delegated so this stays RN-only (no
 * router dependency in mobile-core); marking a notification read is handled here.
 */
export function InboxView({
  counterpartLabel = 'Conversation',
  initialTab = 'messages',
  onOpenConversation,
  onOpenNotification,
}: {
  counterpartLabel?: string;
  initialTab?: 'messages' | 'alerts';
  onOpenConversation: (contractId: string) => void;
  onOpenNotification: (n: NotificationDto) => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'messages' | 'alerts'>(initialTab);
  const conversations = useConversations();
  const notifications = useNotifications();

  const unreadMsgs = (conversations.data ?? []).reduce((n, c) => n + c.unreadCount, 0);
  const unreadAlerts = (notifications.data ?? []).filter((n) => n.status !== 'read').length;

  async function openNotification(n: NotificationDto) {
    if (n.status !== 'read') {
      await api.markNotificationRead(n.id).catch(() => {});
      await qc.invalidateQueries({ queryKey: qk.notifications });
    }
    onOpenNotification(n);
  }

  return (
    <View style={{ gap: 12 }}>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'messages', label: unreadMsgs > 0 ? `Messages (${unreadMsgs})` : 'Messages' },
          { value: 'alerts', label: unreadAlerts > 0 ? `Alerts (${unreadAlerts})` : 'Alerts' },
        ]}
      />

      {tab === 'messages' ? (
        <>
          {conversations.isLoading && <Loading />}
          {conversations.isError && <EmptyState icon="message-alert-outline" text="Couldn’t load conversations." />}
          {conversations.data && conversations.data.length === 0 && (
            <EmptyState icon="message-outline" text="No conversations yet. They start once a contract begins." />
          )}
          {conversations.data?.map((c) => (
            <Card key={c.id} onPress={() => onOpenConversation(c.contractId)}>
              <View style={styles.row}>
                {/* The tutor's face where the generic glyph was — a parent
                    recognises the person, not the row. `counterpartPhotoUrl` is
                    null whenever the counterpart is a PARENT (only tutors have
                    photos), so a tutor's own inbox keeps the glyph and with it
                    the unread tone. That is the design, not a gap. */}
                {c.counterpartPhotoUrl ? (
                  <Avatar name={c.counterpartName} uri={c.counterpartPhotoUrl} />
                ) : (
                  <IconTile icon="account-tie-outline" tone={c.unreadCount > 0 ? 'brandSoft' : 'sand'} />
                )}
                <View style={{ flex: 1, gap: 1 }}>
                  <Text style={styles.h3}>{c.counterpartName || counterpartLabel}</Text>
                  <Text numberOfLines={1} style={styles.muted}>
                    {c.lastMessage ? c.lastMessage.body : 'No messages yet'}
                  </Text>
                </View>
                {c.unreadCount > 0 ? <Badge label={String(c.unreadCount)} tone="brand" /> : null}
              </View>
            </Card>
          ))}
        </>
      ) : (
        <>
          {notifications.isLoading && <Loading />}
          {notifications.data && notifications.data.length === 0 && (
            <EmptyState icon="bell-outline" text="You’re all caught up." />
          )}
          {notifications.data?.map((n) => {
            const meta = templateMeta(n.template);
            const unread = n.status !== 'read';
            return (
              <Card key={n.id} onPress={() => openNotification(n)}>
                <View style={styles.row}>
                  <IconTile icon={meta.icon} tone={unread ? 'brandSoft' : 'sand'} />
                  <View style={{ flex: 1, gap: 1 }}>
                    {/* The server renders the title and body from the row's own
                        payload, so the inbox says the same thing the push banner
                        did — with the time, the amount and the names in it. An
                        older server sends neither, so the per-template title is
                        still the fallback and the body simply does not render. */}
                    <Text style={[styles.h3, !unread && { color: colors.inkSoft }]}>
                      {n.title ?? meta.title}
                    </Text>
                    {n.body ? <Muted>{n.body}</Muted> : null}
                    <Muted>
                      {new Date(n.createdAt).toLocaleString(undefined, {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </Muted>
                  </View>
                  {unread ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.brand }} /> : null}
                </View>
              </Card>
            );
          })}
        </>
      )}
    </View>
  );
}
