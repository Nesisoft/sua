import { useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { LessonLocationSuggestionDto, MeetingContactDto, MeetingPointDto } from '@sua/shared';
import { geoUri, mapsUrl, telUri } from '@sua/shared';
import { useApi } from '../provider';
import { qk } from '../query/keys';
import { useMeetingPoint } from '../query/hooks';
import { AlertNote, Button, Card, Divider, IconTile, Muted, SkeletonCard } from '../ui';
import { colors, fonts } from '../theme';
import { useToast } from '../ui/toast';

/**
 * Where an in-person lesson happens, and how the two parties reach each other.
 *
 * This exists because of one tester's question: a verified tutor accepted an
 * in-person contract, had a confirmed timetable, and the product never told
 * them where to go. Virtual lessons got a meeting link; in-person got nothing.
 *
 * Everything here renders from a single `MeetingPointDto`, whose `disclosed`
 * flag is decided server-side by `MeetingPointService`. The client never
 * re-derives that rule — if the server says no, there is nothing to show, and a
 * screen that guessed differently would leak a home address.
 */

/**
 * Open a coordinate in whatever map app the device has.
 *
 * `geo:` is the one URI both Android and iOS honour for "drop a pin here", and
 * it lets the user pick Waze/Maps/whatever they actually navigate with. It has
 * no meaning in a browser, and Linking rejects it there, so the universal
 * Google Maps URL is the fallback — it also needs no API key, which is why
 * navigation works today while the in-app map picker waits on one.
 */
export async function openInMaps(lat: number, lng: number, label?: string | null): Promise<void> {
  const web = mapsUrl(lat, lng);
  if (Platform.OS === 'web') {
    await Linking.openURL(web);
    return;
  }
  try {
    await Linking.openURL(geoUri(lat, lng, label));
  } catch {
    await Linking.openURL(web);
  }
}

/** Name + a tappable number. Tapping hands off to the dialer. */
export function ContactRow({ contact }: { contact: MeetingContactDto }) {
  const who = contact.role === 'teacher' ? 'Your tutor' : 'The parent';
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <IconTile icon="phone-outline" tone="brand" />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 15 }}>
          {contact.fullName ?? who}
        </Text>
        <Muted>{contact.phoneE164 ?? 'No number on file'}</Muted>
      </View>
      {contact.phoneE164 ? (
        <Button
          title="Call"
          icon="phone"
          full={false}
          compact
          onPress={() => {
            void Linking.openURL(telUri(contact.phoneE164 as string));
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * A tutor's outstanding correction, as the parent decides on it.
 *
 * The distance is the thing that makes this decidable: ~20m round the back of
 * the house is obviously a good correction, while a 4km jump means the tutor
 * went somewhere else entirely and the family should look before accepting.
 * Without it a parent is being asked to approve two numbers they cannot read.
 */
function SuggestionBlock({
  suggestion,
  onApprove,
  onReject,
  busy,
}: {
  suggestion: LessonLocationSuggestionDto;
  onApprove: () => void;
  onReject: () => void;
  busy: boolean;
}) {
  const who = suggestion.byName ?? 'Your tutor';
  const far = suggestion.metresFromCurrent;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <IconTile icon="map-marker-question-outline" tone="accent" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 15 }}>
            {who} suggests a better spot
          </Text>
          <Muted>
            {far === null
              ? 'They have been there and pinned where they think it should be.'
              : far < 1000
                ? `About ${far}m from your pin.`
                : `About ${(far / 1000).toFixed(1)}km from your pin — worth a look before you accept.`}
          </Muted>
        </View>
      </View>

      {suggestion.label ? (
        <AlertNote tone="info" icon="message-text-outline">
          “{suggestion.label}”
        </AlertNote>
      ) : null}

      <Button
        title="See their spot"
        icon="map-search-outline"
        onPress={() => {
          void openInMaps(suggestion.latitude, suggestion.longitude, suggestion.label);
        }}
      />
      <Button title="Use their spot" primary icon="check" disabled={busy} onPress={onApprove} />
      <Button title="Keep mine" icon="close" disabled={busy} onPress={onReject} />
    </View>
  );
}

/**
 * The whole card: where to go, and who to ring when you cannot find it.
 *
 * `onSetLocation` is passed only by the parent's screens — a tutor must never
 * be able to write the place they are told to go, and the API enforces that
 * independently.
 */
function MeetingPointView({
  point,
  isParent,
  onSetLocation,
  onSuggestLocation,
  onApproveSuggestion,
  onRejectSuggestion,
  respondBusy = false,
  showLocation = true,
}: {
  point: MeetingPointDto;
  isParent: boolean;
  onSetLocation?: () => void;
  /**
   * Tutor only — opens the correction picker. Passed by the tutor's screens;
   * the API refuses it for anyone else independently.
   */
  onSuggestLocation?: () => void;
  onApproveSuggestion?: () => void;
  onRejectSuggestion?: () => void;
  respondBusy?: boolean;
  /**
   * A virtual session screen passes false: the contract may still have an
   * in-person line (so the server reports `needsLocation`), but nobody is
   * travelling to a door tonight — only the phone number is useful there.
   */
  showLocation?: boolean;
}) {
  const [opening, setOpening] = useState(false);

  // A fully virtual contract has no door to arrive at, and no reason to swap
  // numbers over directions — the meeting link card covers it instead.
  if (!showLocation && !point.contact) return null;
  if (!point.needsLocation && !point.contact) return null;

  if (!point.disclosed) {
    return (
      <Card>
        <AlertNote tone="info" icon="map-marker-off-outline">
          Contact details are shared once Sua confirms the arrangement, and only
          while it is running.
        </AlertNote>
      </Card>
    );
  }

  const loc = point.location;
  const wantLocation = showLocation && point.needsLocation;

  return (
    <Card>
      {wantLocation ? (
        <>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <IconTile icon="map-marker-outline" tone={loc ? 'brand' : 'sand'} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 15 }}>
                Lesson location
              </Text>
              <Muted>
                {loc
                  ? loc.label || 'Pinned on the map'
                  : isParent
                    ? 'Not set yet — your tutor cannot find you.'
                    : 'The family has not pinned it yet.'}
              </Muted>
            </View>
          </View>

          {loc ? (
            <Button
              title={opening ? 'Opening…' : 'Get directions'}
              primary
              icon="directions"
              disabled={opening}
              onPress={() => {
                setOpening(true);
                void openInMaps(loc.latitude, loc.longitude, loc.label).finally(() =>
                  setOpening(false),
                );
              }}
            />
          ) : null}

          {isParent && onSetLocation ? (
            <Button
              title={loc ? 'Change the pin' : 'Set the lesson location'}
              icon="map-marker-plus-outline"
              onPress={onSetLocation}
            />
          ) : null}

          {!loc && !isParent ? (
            <AlertNote tone="warn" icon="alert-outline">
              Ring the parent for directions — and ask them to pin it in the app
              so you have it next time.
            </AlertNote>
          ) : null}

          {/*
            The tutor's correction. Offered only once a pin EXISTS — there is
            nothing to correct otherwise, and the note above already tells them
            what to do in that case. This is the whole point of the feature: a
            tutor who has been to the door is the best-informed person about
            where it is, and until now had no way to say so.
          */}
          {!isParent && loc && point.suggestion === null && onSuggestLocation ? (
            <Button
              title="This spot is wrong"
              icon="map-marker-alert-outline"
              onPress={onSuggestLocation}
            />
          ) : null}

          {!isParent && point.suggestion ? (
            <AlertNote tone="info" icon="clock-outline">
              Your correction has been sent. The family will confirm it — until
              they do, directions still point at their original spot.
            </AlertNote>
          ) : null}

          {isParent && point.suggestion && onApproveSuggestion && onRejectSuggestion ? (
            <>
              <Divider />
              <SuggestionBlock
                suggestion={point.suggestion}
                onApprove={onApproveSuggestion}
                onReject={onRejectSuggestion}
                busy={respondBusy}
              />
            </>
          ) : null}
        </>
      ) : null}

      {wantLocation && point.contact ? <Divider /> : null}
      {point.contact ? <ContactRow contact={point.contact} /> : null}
    </Card>
  );
}

/**
 * The card as screens use it: give it a contract, it fetches and renders.
 *
 * The fetch lives here rather than on the screens on purpose — every TUTOR read
 * is written to `audit_log`, so the request must happen when a tutor actually
 * opens a screen showing the card, never speculatively from a list.
 */
export function MeetingPointCard({
  contractId,
  isParent,
  onSetLocation,
  onSuggestLocation,
  showLocation = true,
}: {
  contractId: string | undefined;
  isParent: boolean;
  onSetLocation?: () => void;
  onSuggestLocation?: () => void;
  showLocation?: boolean;
}) {
  const q = useMeetingPoint(contractId);
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();

  /*
   * Approving/rejecting lives HERE rather than on each screen, for the same
   * reason the fetch does: every screen that shows the card should get the
   * whole interaction, and a screen that forgot to wire it would silently show
   * a correction the parent could not answer.
   */
  const respond = useMutation({
    mutationFn: (accept: boolean) =>
      accept
        ? api.approveLessonLocationSuggestion(contractId as string)
        : api.rejectLessonLocationSuggestion(contractId as string),
    onSuccess: async (_d, accept) => {
      toast.success(accept ? 'Lesson location updated' : 'Kept your original spot');
      await qc.invalidateQueries({ queryKey: qk.meetingPoint(contractId as string) });
    },
    onError: () => toast.error('Could not save that. Check your connection and try again.'),
  });

  if (q.isPending) return <SkeletonCard lines={2} />;
  if (q.isError || !q.data) {
    return (
      <Card>
        <AlertNote tone="warn" icon="cloud-off-outline">
          Couldn’t load the lesson location or contact details. Check your
          connection and pull to refresh.
        </AlertNote>
      </Card>
    );
  }
  return (
    <MeetingPointView
      point={q.data}
      isParent={isParent}
      onSetLocation={onSetLocation}
      onSuggestLocation={onSuggestLocation}
      onApproveSuggestion={() => respond.mutate(true)}
      onRejectSuggestion={() => respond.mutate(false)}
      respondBusy={respond.isPending}
      showLocation={showLocation}
    />
  );
}
