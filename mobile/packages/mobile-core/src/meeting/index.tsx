import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { isAllowedMeetingLink, MEETING_LINK_REFUSED, type SessionDto } from '@sua/shared';
import { AlertNote, Button, Card, Field, IconTile, Muted } from '../ui';
import { colors, fonts } from '../theme';
import { useApi } from '../provider';
import { useToast } from '../ui/toast';
import { qk } from '../query/keys';
import { useQueryClient } from '@tanstack/react-query';

/**
 * Where a virtual lesson actually happens.
 *
 * The room lives on the CONTRACT (migration 0015). Who provides it depends on
 * the API's setting, and each session says which (`meetingRoomBy`):
 *  - `sua`: Sua creates a Google Meet room when the match is confirmed and
 *    locks it when the arrangement ends (migration 0020). Nobody types a link.
 *  - `tutor`: the tutor pastes a link to their own Google Meet, Zoom or Teams
 *    room, and nothing else is accepted.
 * A session that has already opened keeps the link it actually used, and no link
 * is sent at all once an arrangement has ended or its tutor is suspended.
 */

/** Read-only view of the lesson room, for whoever is joining. */
export function MeetingLinkCard({ session, forTutor = false }: { session: SessionDto; forTutor?: boolean }) {
  if (session.mode !== 'virtual') return null;
  const link = session.externalLink;
  const bySua = session.meetingRoomBy === 'sua';
  const missing = bySua
    ? 'Sua is setting up the lesson room. It will appear here — there is nothing you need to do.'
    : forTutor
      ? 'Add your meeting link so the family can join.'
      : 'Your tutor has not shared one yet.';

  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <IconTile icon="video-outline" tone={link ? 'brand' : 'sand'} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 15 }}>
            {bySua ? 'Lesson room' : 'Meeting link'}
          </Text>
          {bySua && link ? <Muted>Google Meet, set up by Sua for these lessons.</Muted> : null}
          <Muted>{link ?? missing}</Muted>
        </View>
      </View>
      {bySua && link ? (
        <Muted>
          {forTutor
            ? 'Every online lesson with this family happens here. Do not move a lesson to another app: it would be outside Sua’s payment protection and safeguarding.'
            : 'Anyone with this link can join, so please do not share it. Your child does not need a Google account: they can type their first name when Meet asks.'}
        </Muted>
      ) : null}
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
  const [saving, setSaving] = useState(false);
  const api = useApi();
  const toast = useToast();
  const qc = useQueryClient();
  // Sua's own room cannot be changed by the tutor; MeetingLinkCard shows it.
  if (session.mode !== 'virtual' || session.meetingRoomBy === 'sua') return null;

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

  // The server's rule exactly, so a refused link is caught before it is sent.
  const invalid = value.trim().length > 0 && !isAllowedMeetingLink(value.trim());
  const canSave = value.trim().length > 0 && !invalid && value.trim() !== session.externalLink;

  const save = async () => {
    setSaving(true);
    try {
      await api.setMeetingLink(session.contractId, value.trim());
      await qc.invalidateQueries({ queryKey: qk.sessions });
      setOpen(false);
      toast.success('Meeting link saved — the family can see it now');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the link');
    } finally {
      setSaving(false);
    }
  };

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
          {MEETING_LINK_REFUSED}
        </AlertNote>
      ) : (
        <Muted>
          Paste your Google Meet, Zoom or Teams link. Saving it now means the family can see where
          to go before the lesson starts, and it carries over to your next lesson with them.
        </Muted>
      )}
      {/*
        Saving is separate from joining, which is the entire point of this
        change: the 24h-ahead reminder asks for a link, and until now the only
        way to attach one was to tap Join — so a tutor preparing in advance had
        nowhere to put it, and the family saw "your tutor has not shared one yet"
        right up until the lesson opened.
      */}
      <Button
        title={saving ? 'Saving…' : 'Save link'}
        primary
        icon="content-save-outline"
        disabled={!canSave || saving}
        onPress={() => void save()}
      />
    </Card>
  );
}

// Where an in-person lesson happens, and the two parties' numbers. Kept beside
// the virtual meeting link: both answer the same question — "where do I go?" —
// for the two delivery modes.
export { MeetingPointCard, ContactRow, openInMaps } from './meeting-point';
export { LessonLocationPicker } from './location-picker';
