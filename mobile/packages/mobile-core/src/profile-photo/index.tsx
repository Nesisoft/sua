import { useState } from 'react';
import { Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { TeacherProfileDto } from '@sua/shared';
import { profilePhotoUploader, type PhotoSource } from '../devices/uploader';
import { useApi } from '../provider';
import { qk } from '../query/keys';
import { colors, fonts } from '../theme';
import { AlertNote, Avatar, Button, Card, Muted } from '../ui';
import { useConfirm } from '../ui/dialog';
import { useToast } from '../ui/toast';

/**
 * The tutor's profile photo — capture, state, and what families can see.
 *
 * Every photo is checked by a person before any family sees it (user decision,
 * 2026-10): this is imagery shown to parents on a child-safety product. The
 * part worth understanding is what happens to the photo they ALREADY have —
 * it stays live the whole time a replacement is being reviewed, so changing a
 * photo never costs a tutor their card, and a rejection leaves them exactly as
 * they were.
 *
 * Shared by onboarding and the profile screen: a tutor adding a photo during
 * registration and one changing it two months later are the same interaction,
 * and keeping it one component is what stops the two drifting.
 */
export function ProfilePhotoCard({
  profile,
  onChanged,
}: {
  profile: TeacherProfileDto | undefined;
  /** Called after any change, so a screen can refetch alongside the cache invalidation. */
  onChanged?: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  const review = profile?.photoReview;
  const livePhoto = profile?.photoUrl ?? null;
  const pending = review?.status === 'pending';
  // A note survives until the next submission, which is what lets a tutor read
  // why yesterday's photo was turned down.
  const rejectedNote = review?.status === 'rejected' ? review.reviewNote : null;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: qk.profile });
    onChanged?.();
  };

  const capture = async (source: PhotoSource) => {
    setBusy(true);
    try {
      const { key, contentType } = await profilePhotoUploader.capture(api, source);
      await api.setProfilePhoto({ key, contentType });
      await refresh();
      toast.show(
        livePhoto
          ? 'Sent for review. Your current photo stays up until the new one is approved.'
          : 'Sent for review. We will let you know as soon as it is approved.',
      );
    } catch (err) {
      const message = (err as Error).message;
      // Cancelling the picker is not a failure and should not read like one.
      if (message !== 'No photo selected') toast.show(message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: 'Remove your photo?',
      message:
        'Families will see your initials instead. You can add a photo again at any time.',
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.removeProfilePhoto();
      await refresh();
      toast.show('Photo removed.');
    } catch (err) {
      toast.show((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // What the tutor is shown is what FAMILIES currently see — the approved
  // photo — with anything in review presented beside it rather than in place of
  // it. Showing the pending one as though it were live is the single most
  // misleading thing this card could do.
  const hasAnything = Boolean(livePhoto) || pending;

  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <Avatar name={profile?.fullName} uri={livePhoto} size={64} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 15 }}>
            Your photo
          </Text>
          <Muted>
            {livePhoto
              ? 'Families see this when they search for a tutor.'
              : 'Families see your initials until you add one.'}
          </Muted>
        </View>
        {pending && review?.pendingPhotoUrl ? (
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Avatar name={profile?.fullName} uri={review.pendingPhotoUrl} size={44} />
            <Text style={{ fontFamily: fonts.body, color: colors.muted, fontSize: 11 }}>
              In review
            </Text>
          </View>
        ) : null}
      </View>

      {pending ? (
        <AlertNote tone="info">
          {livePhoto
            ? 'Your new photo is being checked. The photo above stays up until it is approved.'
            : 'Your photo is being checked. Families will see it once it is approved.'}
        </AlertNote>
      ) : null}

      {rejectedNote ? (
        <AlertNote tone="warn">{`We could not use your last photo: ${rejectedNote}`}</AlertNote>
      ) : null}

      {/*
        Stacked, not side by side: at phone width two flex buttons truncate the
        second label to "Choose a p…", which reads as a broken control — and it
        would only get worse with a larger system font. The order is also the
        hierarchy: a profile photo is a selfie, so the camera is the expected
        path and the library is the alternative.
      */}
      <Button
        title="Take a photo"
        icon="camera-outline"
        primary
        disabled={busy}
        onPress={() => void capture('camera')}
      />
      <Button
        title="Choose from your photos"
        icon="image-outline"
        tone="ghost"
        disabled={busy}
        onPress={() => void capture('library')}
      />

      {hasAnything ? (
        <Button title="Remove photo" tone="danger" disabled={busy} onPress={() => void remove()} />
      ) : null}

      <Muted>
        A clear photo of your face helps families choose you. Every photo is checked by the Sua
        team before families see it.
      </Muted>
    </Card>
  );
}
