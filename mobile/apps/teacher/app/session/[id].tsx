import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import {
  AlertNote,
  Button,
  Card,
  CheckinCapture,
  Chip,
  Field,
  GreenHeader,
  GreenScreen,
  IconTile,
  Label,
  Loading,
  Muted,
  QrView,
  MeetingLinkCard,
  MeetingLinkField,
  MeetingPointCard,
  ReportProblemButton,
  ReportWelfareConcernButton,
  Screen,
  StatusBadge,
  colors,
  fonts,
  qk,
  shortDateTime,
  styles,
  useApi,
  useCheckinWindow,
  useSession,
  useToast,
} from '@sua/mobile-core';

const ENGAGEMENT = [
  { value: 1 as const, label: 'Low' },
  { value: 2 as const, label: 'Medium' },
  { value: 3 as const, label: 'High' },
];

export default function SessionDetail() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: session, isLoading } = useSession(id);
  // The API refuses an earlier check-in, so the buttons wait for the window too.
  const checkin = useCheckinWindow(session?.scheduledStart);

  const [nonce, setNonce] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [topics, setTopics] = useState('');
  const [engagement, setEngagement] = useState<1 | 2 | 3>(3);
  const [homework, setHomework] = useState('');
  const [busy, setBusy] = useState(false);
  // Prefilled with the room this contract already uses, so a recurring lesson is
  // one tap and the tutor never re-types the link.
  const [meetingLink, setMeetingLink] = useState('');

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

  // Auto-advance while waiting for the parent to scan is handled by useSession's
  // refetchInterval (polls the live check-in states), so no screen-local poll here.

  // Seed the meeting link from whatever this contract is already using, once.
  const inheritedLink = session?.externalLink;
  useEffect(() => {
    if (inheritedLink) setMeetingLink((v) => v || inheritedLink);
  }, [inheritedLink]);

  // Live countdown on the check-in token.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  const countdown = useMemo(() => {
    if (!expiresAt) return null;
    const ms = new Date(expiresAt).getTime() - now;
    if (ms <= 0) return '0:00';
    const total = Math.floor(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }, [expiresAt, now]);
  const expired = countdown === '0:00';

  if (isLoading || !session) {
    return (
      <Screen header={<GreenHeader title="Session" onBack={back} compact />}>
        <Loading text="Loading session…" />
      </Screen>
    );
  }

  const virtual = session.mode === 'virtual';
  const s = session.status;

  // --- immersive: showing the QR, waiting for the parent to scan (in-person) ---
  if (!virtual && nonce && s !== 'open' && ['scheduled', 'reminded', 'teacher_arrived'].includes(s)) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <GreenScreen onBack={back}>
          <Text style={ui.bigWhite}>Show this to the parent</Text>
          <Text style={ui.subWhite}>They scan this code to confirm you’ve both arrived and start the session.</Text>
          <View style={ui.qrCard}>
            <QrView value={nonce} />
          </View>
          {expired ? (
            // The token lasts 5 minutes and a real doorstep often takes longer.
            // Without this the tutor is stranded on a dead code and the lesson
            // ends as a terminal no-show with the escrow trapped.
            <>
              <Text style={ui.subWhite}>This code has expired.</Text>
              <Button
                title="Get a new code"
                accent
                loading={busy}
                onPress={() =>
                  act(async () => {
                    const token = await api.arrive(id);
                    setNonce(token.nonce);
                    setExpiresAt(token.expiresAt);
                  })
                }
              />
            </>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={ui.pulse} />
              <Text style={ui.subWhite}>Waiting for parent · code expires in {countdown ?? '—'}</Text>
            </View>
          )}
        </GreenScreen>
      </>
    );
  }

  // --- immersive: scanning the parent's close code ---
  if (!virtual && s === 'open' && scanning) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <GreenScreen onBack={() => setScanning(false)}>
          <Text style={ui.bigWhite}>End the session</Text>
          <Text style={ui.subWhite}>Scan the parent’s close code, or type it in — either works.</Text>
          {/* One card, one explicit choice. Closing matters as much as opening: a
              session that never closes is never logged, verified or paid. */}
          <View style={[ui.qrCard, { alignSelf: 'stretch' }]}>
            <CheckinCapture
              busy={busy}
              scanHint="the parent’s close code"
              codeLabel="Enter the code on the parent’s screen"
              onSubmit={(code) => {
                setScanning(false);
                void act(() => api.scanClose(id, code), 'Session closed — log it next');
              }}
            />
          </View>
        </GreenScreen>
      </>
    );
  }

  // --- immersive: session open ---
  if (!virtual && s === 'open') {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <GreenScreen onBack={back}>
          <View style={ui.checkCircle}>
            <Text style={{ color: colors.brandInk, fontSize: 40 }}>✓</Text>
          </View>
          <Text style={ui.bigWhite}>Parent checked in</Text>
          <Text style={ui.subWhite}>Session is open. Both devices confirmed co-presence. Teach away — close when you’re done.</Text>
          <View style={{ alignSelf: 'stretch', paddingHorizontal: 8 }}>
            <Button title="End & log session" tone="white" onPress={() => setScanning(true)} />
          </View>
        </GreenScreen>
      </>
    );
  }

  // --- normal screen (start / virtual / log / summary) ---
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
        Where to go, and the number to ring when the gate is locked. Above the
        check-in action on purpose: a tutor needs directions BEFORE they arrive,
        and not knowing was costing real lessons (a tutor who cannot find the
        house marks no_access, which bills the family 30% for a lesson that
        never happened).
      */}
      <MeetingPointCard
        contractId={session.contractId}
        isParent={false}
        showLocation={!virtual}
        onSuggestLocation={() => router.push(`/lesson-location/${session.contractId}`)}
      />

      {/* start */}
      {['scheduled', 'reminded', 'teacher_arrived'].includes(s) && (
        <>
          {/* Once the tutor has arrived they are inside the window already. */}
          {s !== 'teacher_arrived' && checkin.note ? (
            <AlertNote tone="info" icon="clock-outline">{checkin.note}</AlertNote>
          ) : null}
          {virtual ? (
            <>
              {/* Sua's room (Google setting) is shown, not edited; a tutor's own
                  link is confirmed or changed before joining. */}
              {session.meetingRoomBy === 'sua' ? (
                <MeetingLinkCard session={session} forTutor />
              ) : (
                <MeetingLinkField session={session} value={meetingLink} onChange={setMeetingLink} />
              )}
              <Button
                title="Join session"
                primary
                loading={busy}
                icon="video"
                disabled={!checkin.open}
                onPress={() =>
                  act(
                    () =>
                      api.virtualJoin(
                        id,
                        session.meetingRoomBy === 'sua' ? undefined : meetingLink.trim() || undefined,
                      ),
                    'Joined — waiting for the student',
                  )
                }
              />
            </>
          ) : (
            <Button
              title="I've arrived — check in"
              accent
              loading={busy}
              disabled={s !== 'teacher_arrived' && !checkin.open}
              onPress={() =>
                act(async () => {
                  const token = await api.arrive(id);
                  setNonce(token.nonce);
                  setExpiresAt(token.expiresAt);
                })
              }
            />
          )}
          <Button
            title="Parent not home"
            tone="ghost"
            loading={busy}
            disabled={s !== 'teacher_arrived' && !checkin.open}
            onPress={() => act(() => api.reportNoAccess(id), 'Reported — no-access recorded')}
          />
        </>
      )}

      {/* virtual close */}
      {virtual && s === 'open' && (
        <>
          {/* The lesson is live — this is the moment the link matters most. */}
          <MeetingLinkCard session={session} forTutor />
          <Button title="End session" primary loading={busy} onPress={() => act(() => api.virtualClose(id), 'Session closed — log it next')} />
        </>
      )}

      {/* log form */}
      {s === 'closed' && (
        <Card>
          <Text style={styles.h2}>Log the session</Text>
          <Muted>Submit within 2 hours to release your payment.</Muted>
          <Field label="Topics covered" value={topics} onChangeText={setTopics} multiline placeholder="What did you cover?" />
          <View style={{ gap: 6 }}>
            <Label>Engagement</Label>
            <View style={styles.row}>
              {ENGAGEMENT.map((e) => (
                <Chip key={e.value} label={e.label} active={engagement === e.value} onPress={() => setEngagement(e.value)} />
              ))}
            </View>
          </View>
          <Field label="Homework & note to parent" value={homework} onChangeText={setHomework} multiline placeholder="Optional" />
          <Button
            title="Submit log"
            primary
            loading={busy}
            disabled={!topics}
            onPress={() => act(() => api.submitLog(id, { topicsCovered: topics, engagement, homework: homework || undefined }), 'Log submitted — parent notified')}
          />
        </Card>
      )}

      {['logged', 'verified', 'settled'].includes(s) && (
        <Card tone="brand">
          <View style={styles.row}>
            <IconTile icon="check-circle" tone="brand" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.h3, { color: colors.brandDark }]}>Log submitted</Text>
              <Muted style={{ color: colors.inkSoft }}>
                {s === 'settled' ? 'Payment released to your wallet.' : 'This session is being verified and settled.'}
              </Muted>
            </View>
          </View>
        </Card>
      )}

      <Button title="Contract changes" tone="ghost" icon="swap-horizontal" onPress={() => router.push(`/amendments/${session.contractId}`)} />

      {['logged', 'verified'].includes(s) && <ReportProblemButton sessionId={id} />}

      {/* The child-safety declaration every tutor signs promises this path. */}
      <ReportWelfareConcernButton wardId={session.wardId ?? undefined} contractId={session.contractId} />

      {s === 'disputed' && (
        <>
          <AlertNote tone="warn" icon="scale-balance">This session is under dispute — our team is reviewing. Settlement is paused.</AlertNote>
          <Button title="View disputes" tone="ghost" icon="gavel" onPress={() => router.push('/disputes')} />
        </>
      )}

      {['no_access', 'teacher_no_show', 'cancelled', 'expired'].includes(s) && (
        <AlertNote tone="warn" icon="information-outline">This session is {s.replace(/_/g, ' ')} — no further action needed here.</AlertNote>
      )}
    </Screen>
  );
}

const ui = {
  bigWhite: { fontFamily: fonts.display, color: colors.brandInk, fontSize: 28, textAlign: 'center' as const, letterSpacing: -0.5 },
  subWhite: { fontFamily: fonts.body, color: 'rgba(255,255,255,0.85)', fontSize: 14, textAlign: 'center' as const, lineHeight: 20, paddingHorizontal: 12 },
  qrCard: { backgroundColor: colors.brandInk, borderRadius: 20, padding: 18 },
  pulse: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#7BE0B0' },
  checkCircle: { width: 96, height: 96, borderRadius: 48, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center' as const, justifyContent: 'center' as const },
};
