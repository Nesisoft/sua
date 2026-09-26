import { Linking, Text, View } from 'react-native';
import { mailtoUrl, supportSubject, telUrl, whatsappUrl, type SupportChannelsDto } from '@sua/shared';
import { ReportWelfareConcernButton } from '../trust';
import { EmergencyContacts } from './emergency';
import { useSupport } from '../query/hooks';
import { loadState } from '../query/load-state';
import { useAuth } from '../provider';
import { useToast } from '../ui/toast';
import { AlertNote, Button, Card, ListRow, Muted, SectionTitle, Skeleton } from '../ui';
import { fonts } from '../theme';

/** Where the host app should navigate for each self-service route. */
export interface HelpRoutes {
  disputes?: () => void;
  payments?: () => void;
  privacy?: () => void;
  legal?: () => void;
  /**
   * Where a parent goes to report a concern ABOUT A TUTOR. Naming a tutor is
   * required, so it cannot be done from here — the arrangements list is where
   * they pick one.
   */
  tutorConcern?: () => void;
  /** The concerns this user has already raised about a child, and their status. */
  myWelfareReports?: () => void;
}

/**
 * The help screen, shared by both apps.
 *
 * Three properties are load-bearing:
 *
 *  1. It works SIGNED OUT. Every other inbound route in Sua sits behind the JWT
 *     guard, so the people most likely to need help — anyone who cannot get a
 *     one-time code — were outside all of them. `useSupport` hits a public
 *     endpoint and the account-only rows simply do not render without a session.
 *
 *  2. It NEVER invents a contact. With nothing configured it says so and leads
 *     with what the person can still do themselves, rather than showing a
 *     number nobody answers.
 *
 *  3. It never confuses "we could not load the channels" with "there are none".
 *     Those need opposite messages — one says retry, the other says stop
 *     waiting for a phone number — so the branch is decided by `loadState`,
 *     never by absent data. Telling someone Sua publishes no way to reach it,
 *     because their connection dropped, is the worst failure this screen has.
 */
export function HelpView({ routes = {} }: { routes?: HelpRoutes }) {
  const support = useSupport();
  const toast = useToast();
  const session = useAuth((s) => s.session);
  const state = loadState(support);
  const subject = supportSubject(session?.role ?? null);

  // A dead dialer/mail-client must not fail silently on the product's last
  // resort: the person is left tapping a row that does nothing.
  const open = (url: string, what: string) => {
    void Linking.openURL(url).catch(() => toast.error(`Couldn’t open ${what} on this device`));
  };

  const selfServe = [
    session && routes.disputes
      ? {
          key: 'disputes',
          icon: 'gavel' as const,
          title: 'A lesson or a charge',
          subtitle: 'Dispute a lesson — money stays held until it is settled',
          onPress: routes.disputes,
        }
      : null,
    session && routes.payments
      ? {
          key: 'payments',
          icon: 'cash-refund' as const,
          title: 'Money owed back to you',
          subtitle: 'Refunds Sua is sending to your mobile money',
          onPress: routes.payments,
        }
      : null,
    session && routes.privacy
      ? {
          key: 'privacy',
          icon: 'shield-account' as const,
          title: 'Your data',
          subtitle: 'Export or delete everything Sua holds about you',
          onPress: routes.privacy,
        }
      : null,
    session?.role === 'parent' && routes.tutorConcern
      ? {
          key: 'tutor-concern',
          icon: 'account-alert' as const,
          title: 'A concern about your tutor',
          subtitle: 'Open the arrangement and report it — welfare and safety act the same day',
          onPress: routes.tutorConcern,
        }
      : null,
    routes.legal
      ? {
          key: 'legal',
          icon: 'file-document-outline' as const,
          title: 'Terms & Privacy Policy',
          subtitle: 'What you agreed to, and your rights under Act 843',
          onPress: routes.legal,
        }
      : null,
  ].filter(Boolean) as {
    key: string;
    icon: 'gavel' | 'cash-refund' | 'shield-account' | 'file-document-outline' | 'account-alert';
    title: string;
    subtitle: string;
    onPress: () => void;
  }[];

  return (
    <View style={{ gap: 16 }}>
      {/* Above Sua's own details on purpose: we answer in working hours, the
          police answer now. */}
      <EmergencyContacts />

      <SectionTitle>Contact Sua</SectionTitle>
      <ContactChannels
        state={state}
        channels={support.data}
        subject={subject}
        onOpen={open}
        onRetry={() => void support.refetch()}
      />

      {session ? (
        <>
          <SectionTitle>Raise a concern</SectionTitle>
          <Card>
            <Muted>
              Worried about a <Text style={{ fontFamily: fonts.semibold }}>child&rsquo;s</Text> safety or
              wellbeing? Tell us and our safeguarding team reviews it the same day.
              {session?.role === 'parent'
                ? ' To report a concern about your tutor, use the arrangement below — that one names them.'
                : ''}
            </Muted>
            <ReportWelfareConcernButton />
            {session && routes.myWelfareReports ? (
              <Button
                title="Concerns you’ve reported"
                tone="ghost"
                icon="clipboard-text-clock-outline"
                onPress={routes.myWelfareReports}
              />
            ) : null}
          </Card>
        </>
      ) : null}

      {selfServe.length > 0 ? (
        <>
          <SectionTitle>Sort it out yourself</SectionTitle>
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {selfServe.map((row) => (
              <ListRow
                key={row.key}
                icon={row.icon}
                iconTone="brandSoft"
                title={row.title}
                subtitle={row.subtitle}
                onPress={row.onPress}
              />
            ))}
          </Card>
        </>
      ) : null}
    </View>
  );
}

function ContactChannels({
  state,
  channels,
  subject,
  onOpen,
  onRetry,
}: {
  state: 'loading' | 'error' | 'ready';
  channels: SupportChannelsDto | undefined;
  subject: string;
  onOpen: (url: string, what: string) => void;
  onRetry: () => void;
}) {
  if (state === 'loading') {
    return (
      <Card>
        <Skeleton height={18} />
        <Skeleton height={18} width="70%" />
      </Card>
    );
  }

  // NOT the same as "nothing is configured" — the opposite advice applies.
  if (state === 'error' || !channels) {
    return (
      <Card>
        <Muted>
          We couldn&rsquo;t load our contact details just now. Check your connection
          and try again.
        </Muted>
        <Button title="Try again" tone="ghost" onPress={onRetry} />
      </Card>
    );
  }

  if (!channels.available) {
    return (
      <AlertNote tone="info" icon="information">
        We are still setting up our public contact line. In the meantime, the options
        on this screen reach the right team directly.
      </AlertNote>
    );
  }

  return (
    <>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        {channels.whatsappE164 ? (
          <ListRow
            icon="whatsapp"
            iconTone="brandSoft"
            title="WhatsApp"
            subtitle={channels.whatsappE164}
            onPress={() => onOpen(whatsappUrl(channels.whatsappE164 as string, subject), 'WhatsApp')}
          />
        ) : null}
        {channels.phoneE164 ? (
          <ListRow
            icon="phone"
            iconTone="brandSoft"
            title="Call us"
            subtitle={channels.phoneE164}
            onPress={() => onOpen(telUrl(channels.phoneE164 as string), 'the dialer')}
          />
        ) : null}
        {channels.email ? (
          <ListRow
            icon="email"
            iconTone="brandSoft"
            title="Email"
            subtitle={channels.email}
            onPress={() => onOpen(mailtoUrl(channels.email as string, subject), 'your email app')}
          />
        ) : null}
      </Card>
      {/* Only alongside a real channel: opening hours under "no line yet" would
          imply a line exists. */}
      {channels.hours ? <Muted>{channels.hours}</Muted> : null}
    </>
  );
}
