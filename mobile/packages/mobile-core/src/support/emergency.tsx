import { Linking, View } from 'react-native';
import {
  IMMEDIATE_DANGER_CONTACT_IDS,
  telUrl,
  type EmergencyContactDto,
  type EmergencyContactId,
} from '@sua/shared';
import { useSupport } from '../query/hooks';
import { useToast } from '../ui/toast';
import { AlertNote, Card, ListRow } from '../ui';

/**
 * Who to call before Sua when a child is at risk.
 *
 * Two things shape this file.
 *
 * 1. It lives outside `support/index.tsx` because that module imports
 *    `ReportWelfareConcernButton` from `../trust`, and the welfare-report
 *    dialog needs these numbers too. Importing the barrel from trust would
 *    close a support -> trust -> support cycle, so trust deep-imports this
 *    module, which depends only on ui/query.
 *
 * 2. The rendering half takes PROPS, not context. Paper's `<Portal>` mounts its
 *    children at the PaperProvider, which `AppRoot` puts ABOVE SuaProvider and
 *    ToastProvider — so a component inside a Dialog that calls `useSupport` or
 *    `useToast` throws "useCore must be used within a SuaProvider" and takes the
 *    whole screen down. Call the hooks in the dialog's own component body (which
 *    is outside the Portal) and pass the result in.
 *
 * The numbers come from the server (`GET /support`), never from a constant in
 * the bundle: a wrong emergency number must be correctable by an env change,
 * not by an app-store release that takes days to reach anyone.
 */

/** Read the published contacts, optionally narrowed. Safe only outside a Portal. */
export function useEmergencyContacts(ids?: readonly EmergencyContactId[]): EmergencyContactDto[] {
  const support = useSupport();
  const all = support.data?.emergency ?? [];
  return ids ? all.filter((c) => ids.includes(c.id)) : all;
}

const DEFAULT_LEAD =
  'If a child is in immediate danger, contact the police first. Do not wait for us to reply.';

/**
 * Pure renderer — no context, so it is safe inside a Paper `<Portal>`.
 * `Linking` is a module, not a provider, so dialling from here is fine.
 */
export function EmergencyContactsList({
  contacts,
  lead,
  onError,
}: {
  contacts: EmergencyContactDto[];
  lead?: string;
  onError?: (message: string) => void;
}) {
  const dial = (number: string) => {
    void Linking.openURL(telUrl(number)).catch(() =>
      // The number is still on screen, so say that rather than implying the
      // call itself failed.
      onError?.(`Couldn’t open the dialer — the number is ${number}`),
    );
  };

  const note = (
    <AlertNote tone="danger" icon="shield-alert">
      {lead ?? DEFAULT_LEAD}
    </AlertNote>
  );

  // While the fetch is in flight, or if it failed, the warning still shows — it
  // is the part that does not depend on data. Rendering nothing here would drop
  // a child-safety notice because a request was slow.
  if (contacts.length === 0) return note;

  return (
    <View style={{ gap: 8 }}>
      {note}
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        {contacts.flatMap((c) =>
          // One row per number: a contact with a second line gets a second
          // tappable row rather than a subtitle nobody can dial.
          c.numbers.map((number, i) => (
            <ListRow
              key={`${c.id}:${number}`}
              icon="phone-alert"
              iconTone="danger"
              danger
              title={`${c.name} — ${number}`}
              subtitle={i === 0 ? c.detail : 'Alternative line'}
              onPress={() => dial(number)}
            />
          )),
        )}
      </Card>
    </View>
  );
}

/**
 * The connected component, for an ordinary screen.
 *
 * Do NOT render this inside a Paper `<Portal>` — use `useEmergencyContacts` in
 * the surrounding component and pass the result to `EmergencyContactsList`.
 */
export function EmergencyContacts({
  ids,
  lead,
}: {
  ids?: readonly EmergencyContactId[];
  lead?: string;
}) {
  const contacts = useEmergencyContacts(ids);
  const toast = useToast();
  return <EmergencyContactsList contacts={contacts} lead={lead} onError={(m) => toast.error(m)} />;
}

/** The two that matter when something is happening now. */
export { IMMEDIATE_DANGER_CONTACT_IDS };
export type { EmergencyContactDto };
