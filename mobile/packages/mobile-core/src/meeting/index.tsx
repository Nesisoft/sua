import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { SessionDto } from '@sua/shared';
import { AlertNote, Button, Card, Field, IconTile, Muted } from '../ui';
import { colors, fonts } from '../theme';
import { useApi } from '../provider';
import { useToast } from '../ui/toast';
import { qk } from '../query/keys';
import { useQueryClient } from '@tanstack/react-query';

/**
 * Where a virtual lesson actually happens.
 *
 * Virtual sessions were discoverable, priced, booked, billed and settled — and
 * delivered no call. The room now lives on the CONTRACT (migration 0015), so a
 * tutor can set it in advance and the family sees where to go before anyone taps
 * join. A session that has already opened keeps the link it actually used.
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
  const [saving, setSaving] = useState(false);
  const api = useApi();
  const toast = useToast();
  const qc = useQueryClient();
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
          That does not look like a link. Paste the full address, starting with https://
        </AlertNote>
      ) : (
        <Muted>
          Paste your Zoom, Meet or Teams link. Saving it now means the family can see where to go
          before the lesson starts, and it carries over to your next lesson with them.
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
