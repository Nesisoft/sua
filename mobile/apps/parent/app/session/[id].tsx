import { useEffect, useMemo, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { Dialog, Portal, TouchableRipple } from 'react-native-paper';
import { useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import {
  AlertNote,
  Button,
  Card,
  CheckinCapture,
  Field,
  GreenHeader,
  GreenScreen,
  Icon,
  IconTile,
  ListRow,
  Loading,
  MeetingLinkCard,
  MeetingPointCard,
  Muted,
  QrView,
  ReportConcernButton,
  ReportProblemButton,
  Screen,
  StatusBadge,
  colors,
  fonts,
  qk,
  shortDateTime,
  styles,
  useApi,
  useContractReview,
  useCheckinWindow,
  useSession,
  useToast,
} from '@sua/mobile-core';

const OPENABLE = ['scheduled', 'reminded', 'teacher_arrived'];

export default function ParentSession() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: session, isLoading } = useSession(id);
  // The API refuses an earlier join, so the button waits for the window too.
  const checkin = useCheckinWindow(session?.scheduledStart);

  const [scanning, setScanning] = useState(false);
  const [closeNonce, setCloseNonce] = useState<string | null>(null);
  const [closeExpiry, setCloseExpiry] = useState<string | null>(null);
  const [joinLink, setJoinLink] = useState<{ code: string; link: string } | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  // A review is one per CONTRACT, but this screen is per SESSION — on a term
  // contract that is well over a hundred sessions all offering "Leave a review",
  // every one after the first dead-ending in a raw 400 AFTER the parent had
  // picked stars and typed a comment. So ask first and show what they left.
  const myReview = useContractReview(session?.contractId);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  // Invalidate the LIST key: ['sessions'] prefix-matches ['sessions', id], so
  // this refreshes both this detail AND the Sessions/"up next" list in one call
  // (invalidating the longer per-session key would NOT match the shorter list key).
  const refresh = () => qc.invalidateQueries({ queryKey: qk.sessions });
  const back = () => router.back();

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await fn();
      await refresh();
      if (done) toast.success(done);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  // Advancing when the tutor scans the close code is handled by useSession's
  // refetchInterval (polls the live check-in states), so no screen-local poll here.

  // Live countdown on the close token.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!closeExpiry) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [closeExpiry]);
  const countdown = useMemo(() => {
    if (!closeExpiry) return null;
    const ms = new Date(closeExpiry).getTime() - now;
    if (ms <= 0) return '0:00';
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, [closeExpiry, now]);

  if (isLoading || !session) {
    return (
      <Screen header={<GreenHeader title="Session" onBack={back} compact />}>
        <Loading text="Loading session…" />
      </Screen>
    );
  }

  const virtual = session.mode === 'virtual';
  const s = session.status;

  // --- immersive: parent scanning the tutor's open code (in-person) ---
  if (!virtual && scanning && OPENABLE.includes(s)) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <GreenScreen onBack={() => setScanning(false)}>
          <Text style={ui.bigWhite}>Check in</Text>
          <Text style={ui.subWhite}>Scan the code your tutor is showing, or type it in — either works.</Text>
          {/* The camera is not always available — blocked permission, cracked
              lens, flat battery — so typing is a peer, not a hidden fallback. */}
          <View style={[ui.qrCard, { alignSelf: 'stretch' }]}>
            <CheckinCapture
              busy={busy}
              scanHint="the QR your tutor is showing"
              codeLabel="Enter the code on your tutor’s screen"
              onSubmit={(code) => {
                setScanning(false);
                void act(() => api.scanOpen(id, code), 'Checked in — session open');
              }}
            />
          </View>
        </GreenScreen>
      </>
    );
  }

  // --- immersive: parent showing the close code for the tutor to scan (in-person) ---
  if (!virtual && s === 'open' && closeNonce) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <GreenScreen onBack={back}>
          <Text style={ui.bigWhite}>Show this to your tutor</Text>
          <Text style={ui.subWhite}>They scan this code to end the session and submit the log.</Text>
          <View style={ui.qrCard}>
            <QrView value={closeNonce} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={ui.pulse} />
            <Text style={ui.subWhite}>Waiting for your tutor · code expires in {countdown ?? '—'}</Text>
          </View>
        </GreenScreen>
      </>
    );
  }

  return (
    <Screen header={<GreenHeader title="Session" subtitle={shortDateTime(session.scheduledStart)} onBack={back} compact />}>
      <Card>
        <View style={styles.rowBetween}>
          <View style={styles.row}>
            <IconTile icon={virtual ? 'video-outline' : 'map-marker-outline'} tone="brandSoft" />
            <View style={{ gap: 2 }}>
              <Text style={styles.h3}>{virtual ? 'Virtual session' : 'In-person session'}</Text>
              <Muted>{session.durationMinutes ? `${Math.round(session.durationMinutes / 60)} hr` : shortDateTime(session.scheduledStart)}</Muted>
            </View>
          </View>
          <StatusBadge status={s} />
        </View>
      </Card>

      {/*
        The tutor's number, and (in person) the pin the parent set — a family
        needs to reach a tutor standing at a locked gate as much as the tutor
        needs directions. Tapping "Change the pin" goes to the booking, which
        owns the picker.
      */}
      <MeetingPointCard
        contractId={session.contractId}
        isParent
        showLocation={!virtual}
        onSetLocation={() => router.push(`/lesson-location/${session.contractId}`)}
      />

      {/* start (in-person) */}
      {!virtual && OPENABLE.includes(s) && (
        <>
          {s === 'teacher_arrived' ? (
            <AlertNote tone="info" icon="check-circle">Your tutor has arrived — scan their code to start.</AlertNote>
          ) : (
            <AlertNote tone="info" icon="clock-outline">When your tutor arrives, scan the QR they show to start the session.</AlertNote>
          )}
          <Button title="Scan tutor’s code" accent icon="qrcode-scan" loading={busy} onPress={() => setScanning(true)} />
        </>
      )}

      {/* start (virtual) */}
      {virtual && OPENABLE.includes(s) && (
        <>
          <MeetingLinkCard session={session} />
          {checkin.note ? <AlertNote tone="info" icon="clock-outline">{checkin.note}</AlertNote> : null}
          <Button
            title="Join session"
            primary
            icon="video"
            loading={busy}
            disabled={!checkin.open}
            onPress={() => act(() => api.virtualJoin(id), 'Joined — waiting for your tutor')}
          />
          <Card>
            <View style={styles.row}>
              <IconTile icon="link-variant" tone="accent" />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.h3}>Child joining on their own device?</Text>
                <Muted>Generate a one-time link — no account or login needed. It works once check-in opens.</Muted>
              </View>
            </View>
            {joinLink ? (
              <>
                <AlertNote tone="info" icon="link-variant">Code {joinLink.code} · share the link with your child’s device.</AlertNote>
                <Button title="Open join link" tone="ghost" icon="open-in-new" onPress={() => Linking.openURL(joinLink.link).catch(() => {})} />
              </>
            ) : (
              <Button
                title="Get a join link"
                tone="ghost"
                icon="link-plus"
                loading={busy}
                onPress={() =>
                  act(async () => {
                    const r = await api.createStudentJoinCode(id);
                    setJoinLink({ code: r.code, link: r.link });
                  }, 'Join link ready')
                }
              />
            )}
          </Card>
        </>
      )}

      {/* open (in-person) → parent shows close code */}
      {!virtual && s === 'open' && (
        <>
          <AlertNote tone="info" icon="shield-check">Session is in progress. When it’s done, show the close code for your tutor to scan.</AlertNote>
          <Button
            title="Show close code"
            primary
            icon="qrcode"
            loading={busy}
            onPress={() =>
              act(async () => {
                const t = await api.generateCloseCode(id);
                setCloseNonce(t.nonce);
                setCloseExpiry(t.expiresAt);
              })
            }
          />
        </>
      )}

      {/* open (virtual) */}
      {virtual && s === 'open' && (
        <>
          <MeetingLinkCard session={session} />
          <AlertNote tone="info" icon="video-check">Session is in progress. Your tutor will end and log it when you’re done.</AlertNote>
        </>
      )}

      {/* done */}
      {['closed', 'logged', 'verified', 'settled'].includes(s) && (
        <Card tone="brand">
          <View style={styles.row}>
            <IconTile icon="check-circle" tone="brand" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.h3, { color: colors.brandDark }]}>Session complete</Text>
              <Muted style={{ color: colors.inkSoft }}>
                {s === 'settled' || s === 'verified' ? 'Payment released to your tutor.' : 'Being verified — payment releases shortly.'}
              </Muted>
            </View>
          </View>
        </Card>
      )}
      {['verified', 'settled'].includes(s) &&
        // Only decide once the answer is in: offering the button while the
        // lookup is still in flight is the same "claim from absent data" that
        // flashed the wrong empty states on Home.
        (myReview.data ? (
          <Card>
            <ListRow
              icon="star"
              iconTone="accent"
              title={`You rated ${session.teacherName ?? 'your tutor'} ${myReview.data.rating}/5`}
              subtitle={
                myReview.data.comment
                  ? `"${myReview.data.comment}"`
                  : 'One review covers the whole arrangement, not each lesson.'
              }
            />
            {/* Taken down by Sua: say so, or the parent thinks it is still showing. */}
            {!myReview.data.isPublished ? (
              <Muted style={{ fontSize: 12.5 }}>
                Sua took this review down because it didn&apos;t follow our rules for reviews, so it is not showing on
                the tutor&apos;s profile.
              </Muted>
            ) : null}
          </Card>
        ) : myReview.isSuccess ? (
          <Button title="Leave a review" tone="ghost" icon="star-outline" onPress={() => setReviewOpen(true)} />
        ) : null)}

      {['logged', 'verified'].includes(s) && <ReportProblemButton sessionId={id} />}
      {/* A no-access claim pays the tutor a share of a lesson the family may say
          they were waiting for, and it is decided entirely on the tutor's word.
          The window is the contract's auto-release window. */}
      {s === 'no_access' && <ReportProblemButton sessionId={id} variant="no_access" />}

      {s === 'disputed' && (
        <>
          <AlertNote tone="warn" icon="scale-balance">This session is under dispute — our team is reviewing.</AlertNote>
          <Button title="View disputes" tone="ghost" icon="gavel" onPress={() => router.push('/disputes')} />
        </>
      )}

      {s === 'no_access' && (
        <AlertNote tone="warn" icon="information-outline">
          Your tutor recorded that nobody was home. They are paid part of the lesson fee for the
          trip. If that is wrong, contest it above — once it settles it cannot be changed.
        </AlertNote>
      )}

      {/* `no_access` has its own note above: it is the one of these the family
          can still act on, so the generic "no action needed" line would have
          contradicted the contest button sitting right over it. */}
      {['teacher_no_show', 'cancelled', 'expired'].includes(s) && (
        <AlertNote tone="warn" icon="information-outline">This session is {s.replace(/_/g, ' ')} — no action needed here.</AlertNote>
      )}

      {/* safeguarding — always available */}
      <View style={{ marginTop: 8 }}>
        <ReportConcernButton teacherId={session.teacherId} label="Report a concern about your tutor" />
      </View>


      {/* review dialog */}
      <Portal>
        <Dialog visible={reviewOpen} onDismiss={() => setReviewOpen(false)} style={{ borderRadius: 20, backgroundColor: colors.card }}>
          <Dialog.Title style={{ fontFamily: fonts.displaySemi, color: colors.ink }}>Rate your tutor</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', gap: 4, justifyContent: 'center' }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <TouchableRipple key={n} onPress={() => setRating(n)} borderless style={{ padding: 4 }}>
                  <Icon name={n <= rating ? 'star' : 'star-outline'} size={34} color={colors.accent} />
                </TouchableRipple>
              ))}
            </View>
            <Field label="Comment (optional)" value={comment} onChangeText={setComment} multiline placeholder="How did the sessions go?" />
          </Dialog.Content>
          <Dialog.Actions>
            <Button title="Cancel" tone="ghost" compact full={false} onPress={() => setReviewOpen(false)} />
            <Button
              title="Publish"
              primary
              compact
              full={false}
              loading={busy}
              onPress={() =>
                act(async () => {
                  await api.submitReview(session.contractId, { rating, comment: comment || undefined });
                  // A published review recomputes the tutor's rating server-side —
                  // refresh their profile + reviews so both reflect it.
                  await Promise.all([
                    qc.invalidateQueries({ queryKey: qk.teacher(session.teacherId) }),
                    qc.invalidateQueries({ queryKey: qk.reviews(session.teacherId) }),
                    // …and this contract's own review, so every other session
                    // on it stops offering the button immediately.
                    qc.invalidateQueries({ queryKey: qk.contractReview(session.contractId) }),
                  ]);
                  setReviewOpen(false);
                  setComment('');
                }, 'Review published — thank you!')
              }
            />
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}

const ui = {
  bigWhite: { fontFamily: fonts.display, color: colors.brandInk, fontSize: 28, textAlign: 'center' as const, letterSpacing: -0.5 },
  subWhite: { fontFamily: fonts.body, color: 'rgba(255,255,255,0.85)', fontSize: 14, textAlign: 'center' as const, lineHeight: 20, paddingHorizontal: 12 },
  qrCard: { backgroundColor: colors.brandInk, borderRadius: 20, padding: 18 },
  pulse: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#7BE0B0' },
};
