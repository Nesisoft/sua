import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  Card,
  EmptyState,
  GreenHeader,
  IconTile,
  Loading,
  Muted,
  Screen,
  colors,
  qk,
  styles,
  useApi,
  useNotifications,
} from '@sua/mobile-core';
import type { NotificationDto } from '@sua/shared';

type IconName = React.ComponentProps<typeof IconTile>['icon'];

const TEMPLATE: Record<string, { title: string; icon: IconName }> = {
  session_reminder: { title: 'Session reminder', icon: 'clock-outline' },
  teacher_late: { title: 'Your tutor is running late', icon: 'clock-alert-outline' },
  teacher_no_show: { title: 'Your tutor didn’t show', icon: 'account-alert-outline' },
  session_no_access: { title: 'Session couldn’t start', icon: 'home-alert-outline' },
  ward_joined_session: { title: 'Your child joined a session', icon: 'account-check-outline' },
  progress_summary_ready: { title: 'Monthly progress report ready', icon: 'file-chart-outline' },
  amendment_proposed: { title: 'Change request from your tutor', icon: 'swap-horizontal' },
  amendment_responded: { title: 'Change request updated', icon: 'swap-horizontal' },
  dispute_opened: { title: 'A dispute was opened', icon: 'scale-balance' },
  dispute_resolved: { title: 'Dispute resolved', icon: 'gavel' },
  message_received: { title: 'New message', icon: 'message-text-outline' },
  account_suspended: { title: 'Account update', icon: 'shield-alert-outline' },
  account_reinstated: { title: 'Account reinstated', icon: 'shield-check-outline' },
};

function label(t: string) {
  return TEMPLATE[t] ?? { title: t.replace(/_/g, ' '), icon: 'bell-outline' as IconName };
}

export default function Notifications() {
  const api = useApi();
  const qc = useQueryClient();
  const { data, isLoading } = useNotifications();

  async function open(n: NotificationDto) {
    if (n.status !== 'read') {
      await api.markNotificationRead(n.id).catch(() => {});
      await qc.invalidateQueries({ queryKey: qk.notifications });
    }
    if (n.template === 'message_received') router.push('/(tabs)/chat');
    else if (n.template === 'progress_summary_ready') router.push('/progress');
  }

  return (
    <Screen header={<GreenHeader title="Notifications" onBack={() => router.back()} compact />}>
      {isLoading && <Loading />}
      {data && data.length === 0 && <EmptyState icon="bell-outline" text="You’re all caught up." />}
      {data?.map((n) => {
        const l = label(n.template);
        const unread = n.status !== 'read';
        return (
          <Card key={n.id} onPress={() => open(n)}>
            <View style={styles.row}>
              <IconTile icon={l.icon} tone={unread ? 'brandSoft' : 'sand'} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={[styles.h3, !unread && { color: colors.inkSoft }]}>{l.title}</Text>
                <Muted>{new Date(n.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</Muted>
              </View>
              {unread ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.brand }} /> : null}
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}
