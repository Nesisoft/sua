import { useState } from 'react';
import { Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import type { NotificationDto } from '@sua/shared';
import { useApi } from '../provider';
import { useConversations, useNotifications } from '../query/hooks';
import { qk } from '../query/keys';
import { Badge, Card, EmptyState, IconTile, Loading, Muted, Segmented } from '../ui';
import { colors, styles } from '../theme';

type IconName = ComponentProps<typeof IconTile>['icon'];

/** Notification template → human title + icon. Shared so both apps read alike. */
const TEMPLATE: Record<string, { title: string; icon: IconName }> = {
  session_reminder: { title: 'Session reminder', icon: 'clock-outline' },
  meeting_link_missing: { title: 'Add your meeting link', icon: 'video-off-outline' },
  teacher_late: { title: 'Tutor running late', icon: 'clock-alert-outline' },
  teacher_no_show: { title: 'Tutor didn’t show', icon: 'account-alert-outline' },
  session_no_access: { title: 'Session couldn’t start', icon: 'home-alert-outline' },
  session_log_submitted: { title: 'Session logged', icon: 'note-check-outline' },
  session_cancelled: { title: 'Session cancelled', icon: 'close-circle-outline' },
  ward_joined_session: { title: 'Child joined a session', icon: 'account-check-outline' },
  ward_opened_session: { title: 'Session opened', icon: 'play-circle-outline' },
  progress_summary_ready: { title: 'Monthly progress report ready', icon: 'file-chart-outline' },
  amendment_proposed: { title: 'Change request', icon: 'swap-horizontal' },
  amendment_responded: { title: 'Change request updated', icon: 'swap-horizontal' },
  contract_cancelled: { title: 'Contract cancelled', icon: 'file-remove-outline' },
  dispute_opened: { title: 'A dispute was opened', icon: 'scale-balance' },
  dispute_resolved: { title: 'Dispute resolved', icon: 'gavel' },
  dispute_withdrawn: { title: 'Dispute withdrawn', icon: 'gavel' },
  review_received: { title: 'New review', icon: 'star-outline' },
  message_received: { title: 'New message', icon: 'message-text-outline' },
  account_suspended: { title: 'Account update', icon: 'shield-alert-outline' },
  account_reinstated: { title: 'Account reinstated', icon: 'shield-check-outline' },
  account_safeguarding_action: { title: 'Account update', icon: 'shield-alert-outline' },
  // Money. Every one of these used to render as its raw template name.
  payment_received: { title: 'Payment received', icon: 'cash-check' },
  session_earned: { title: 'Lesson paid', icon: 'cash-plus' },
  payout_paid: { title: 'Withdrawal sent', icon: 'bank-transfer-out' },
  payout_failed: { title: 'Withdrawal failed', icon: 'bank-remove' },
  refund_owed: { title: 'A refund is on its way', icon: 'cash-refund' },
  refund_paid: { title: 'Refund sent', icon: 'cash-check' },
  escrow_funding_due: { title: 'Payment due for next month', icon: 'calendar-clock' },
  escrow_overdue: { title: 'Payment overdue', icon: 'alert-circle-outline' },
  sessions_paused_unpaid: { title: 'Sessions paused — payment needed', icon: 'pause-circle-outline' },
  // Bookings and verification.
  booking_matched: { title: 'You have been matched', icon: 'account-check-outline' },
  booking_rejected: { title: 'We couldn’t match you', icon: 'account-remove-outline' },
  verification_approved: { title: 'You are verified', icon: 'shield-check-outline' },
  verification_rejected: { title: 'Verification not approved', icon: 'shield-off-outline' },
  verification_more_info: { title: 'More information needed', icon: 'file-document-alert-outline' },
  // Safeguarding. Titles stay neutral — an allegation is not a finding.
  sessions_paused_safeguarding: { title: 'Sessions paused', icon: 'pause-circle-outline' },
  contract_ended_safeguarding: { title: 'Tutoring ended', icon: 'file-remove-outline' },
  sessions_resumed: { title: 'Sessions resumed', icon: 'play-circle-outline' },
  safeguarding_complaint_threshold: { title: 'Safeguarding alert', icon: 'shield-alert-outline' },
  safeguarding_welfare_escalation: { title: 'Welfare escalation', icon: 'shield-alert-outline' },
  ops_welfare_report: { title: 'Welfare concern reported', icon: 'shield-alert-outline' },
  welfare_report_resolved: { title: 'Your report has been reviewed', icon: 'shield-check-outline' },
  ops_stuck_session: { title: 'Stuck session', icon: 'alert-circle-outline' },
  // Lessons.
  lesson_location_needed: { title: 'Add your lesson location', icon: 'map-marker-alert-outline' },
  contact_shared: { title: 'Your tutor can now find you', icon: 'account-details-outline' },
};

function templateMeta(t: string) {
  return TEMPLATE[t] ?? { title: t.replace(/_/g, ' '), icon: 'bell-outline' as IconName };
}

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
                <IconTile icon="account-tie-outline" tone={c.unreadCount > 0 ? 'brandSoft' : 'sand'} />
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
                    <Text style={[styles.h3, !unread && { color: colors.inkSoft }]}>{meta.title}</Text>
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
