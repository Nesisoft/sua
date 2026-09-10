import { useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import type { MeetingContactDto, MeetingPointDto } from '@sua/shared';
import { geoUri, mapsUrl, telUri } from '@sua/shared';
import { useMeetingPoint } from '../query/hooks';
import { AlertNote, Button, Card, Divider, IconTile, Muted, SkeletonCard } from '../ui';
import { colors, fonts } from '../theme';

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
  showLocation = true,
}: {
  point: MeetingPointDto;
  isParent: boolean;
  onSetLocation?: () => void;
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
  showLocation = true,
}: {
  contractId: string | undefined;
  isParent: boolean;
  onSetLocation?: () => void;
  showLocation?: boolean;
}) {
  const q = useMeetingPoint(contractId);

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
      showLocation={showLocation}
    />
  );
}
