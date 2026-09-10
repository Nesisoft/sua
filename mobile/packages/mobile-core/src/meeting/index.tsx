import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { SessionDto } from '@sua/shared';
import { AlertNote, Button, Card, Field, IconTile, Muted } from '../ui';
import { colors, fonts } from '../theme';

/**
 * Where a virtual lesson actually happens.
 *
 * Virtual sessions were discoverable, priced, booked, billed and settled — and
 * delivered no call. The link rides on the session's open event and is inherited
 * from the contract's previous session, so a recurring arrangement keeps one
 * room and the family can see it before the tutor taps join.
 */

function looksOpenable(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url.trim());
}

/** Read-only view of the meeting link, for whoever is joining. */
export function MeetingLinkCard({ session }: { session: SessionDto }) {
  if (session.mode !== 'virtual') return null;
  const link = session.externalLink;

  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <IconTile icon="video-outline" tone={link ? 'brand' : 'sand'} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 15 }}>
            Meeting link
          </Text>
          <Muted>{link ?? 'Your tutor has not shared one yet.'}</Muted>
        </View>
      </View>
      {link ? (
        <Button
          title="Open meeting"
          primary
          icon="open-in-new"
          onPress={() => {
            void Linking.openURL(link);
          }}
        />
      ) : null}
    </Card>
  );
}

/**
 * Tutor-side: confirm or change the room before joining.
 *
 * Prefilled with the contract's current room, so the common case (a recurring
 * lesson in the same room) is one tap and the link is never re-typed.
 */
export function MeetingLinkField({
  session,
  value,
  onChange,
}: {
  session: SessionDto;
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(!session.externalLink);
  if (session.mode !== 'virtual') return null;

  if (!open) {
    return (
      <Card>
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <IconTile icon="video-outline" tone="brand" />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 15 }}>
              Meeting link
            </Text>
            <Muted>{value}</Muted>
          </View>
        </View>
        <Button title="Change link" tone="ghost" compact icon="pencil" onPress={() => setOpen(true)} />
      </Card>
    );
  }

  const invalid = value.trim().length > 0 && !looksOpenable(value);
  return (
    <Card>
      <Field
        label="Meeting link"
        value={value}
        onChangeText={onChange}
        placeholder="https://zoom.us/j/…"
        autoCapitalize="none"
        keyboardType="url"
      />
      {invalid ? (
        <AlertNote tone="warn" icon="alert-circle-outline">
          That does not look like a link. Paste the full address, starting with https://
        </AlertNote>
      ) : (
        <Muted>
          Paste your Zoom, Meet or Teams link. The family sees it here, and it carries over to your
          next lesson with them.
        </Muted>
      )}
    </Card>
  );
}

// Where an in-person lesson happens, and the two parties' numbers. Kept beside
// the virtual meeting link: both answer the same question — "where do I go?" —
// for the two delivery modes.
export { MeetingPointCard, ContactRow, openInMaps } from './meeting-point';
export { LessonLocationPicker } from './location-picker';
