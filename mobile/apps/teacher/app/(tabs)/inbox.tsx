import { router, useLocalSearchParams } from 'expo-router';
import { GreenHeader, InboxView, Screen } from '@sua/mobile-core';

export default function Inbox() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return (
    <Screen header={<GreenHeader title="Inbox" subtitle="Messages & alerts" />}>
      <InboxView
        counterpartLabel="Parent"
        initialTab={tab === 'alerts' ? 'alerts' : 'messages'}
        onOpenConversation={(contractId) => router.push(`/chat/${contractId}`)}
        onOpenNotification={(n) => {
          const p = (n.payload ?? {}) as Record<string, unknown>;
          const sessionId = typeof p.sessionId === 'string' ? p.sessionId : undefined;
          const contractId = typeof p.contractId === 'string' ? p.contractId : undefined;
          if (n.template === 'welfare_report_resolved') router.push('/welfare-reports');
          else if (n.template === 'message_received' && contractId) router.push(`/chat/${contractId}`);
          else if (n.template === 'review_received') router.push('/reviews');
          else if (n.template === 'progress_summary_ready') router.push('/progress');
          else if (n.template.startsWith('dispute_')) router.push('/disputes');
          else if ((n.template === 'amendment_proposed' || n.template === 'contract_cancelled') && contractId)
            router.push(`/amendments/${contractId}`);
          else if (sessionId) router.push(`/session/${sessionId}`);
          // Money and timetable alerts carry a contractId, not a session — send
          // the tutor where they can actually see the effect.
          else if (n.template.startsWith('payout_') || n.template === 'session_earned')
            router.push('/wallet');
          else if (n.template === 'sessions_paused_unpaid' || n.template === 'sessions_resumed')
            router.push('/sessions');
          // A verification decision is the tutor's livelihood. The reviewer's note
          // lives on the onboarding/status screen, so send them where they can
          // read what is actually being asked of them.
          else if (n.template.startsWith('verification_')) router.push('/(onboarding)');
        }}
      />
    </Screen>
  );
}
