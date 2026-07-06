import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  Button,
  Card,
  CheckinScanner,
  ErrorText,
  H2,
  Muted,
  QrView,
  Screen,
  StatusBadge,
  shortDateTime,
  styles,
  qk,
  useApi,
  useSession,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

export default function SessionDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const qc = useQueryClient();
  const { data: session, isLoading } = useSession(id);

  const [nonce, setNonce] = useState<string | null>(null); // open QR the parent scans
  const [scanning, setScanning] = useState(false); // camera open to scan the close code
  const [topics, setTopics] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: qk.session(id) });

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (isLoading || !session) {
    return <Screen><Muted>Loading session…</Muted></Screen>;
  }

  const virtual = session.mode === 'virtual';
  const s = session.status;

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: 'Session' }} />
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.body}>{shortDateTime(session.scheduledStart)}</Text>
          <StatusBadge status={s} />
        </View>
        <Muted>{virtual ? 'Virtual session' : 'In-person session'}</Muted>
      </Card>

      <ErrorText>{error}</ErrorText>

      {/* --- open the session --- */}
      {['scheduled', 'reminded', 'teacher_arrived'].includes(s) && (
        <Card>
          <H2>Start the session</H2>
          {virtual ? (
            <Button title="Join session" primary loading={busy} onPress={() => act(() => api.virtualJoin(id))} />
          ) : nonce ? (
            <>
              <Muted>Show this code to the parent to scan.</Muted>
              <QrView value={nonce} />
            </>
          ) : (
            <Button
              title="I've arrived"
              primary
              loading={busy}
              onPress={() =>
                act(async () => {
                  const token = await api.arrive(id);
                  setNonce(token.nonce);
                })
              }
            />
          )}
          <Button title="Parent not home" loading={busy} onPress={() => act(() => api.reportNoAccess(id))} />
        </Card>
      )}

      {/* --- close the session --- */}
      {s === 'open' && (
        <Card>
          <H2>End the session</H2>
          {virtual ? (
            <Button title="End session" primary loading={busy} onPress={() => act(() => api.virtualClose(id))} />
          ) : scanning ? (
            <CheckinScanner
              onScan={(data) => {
                setScanning(false);
                void act(() => api.scanClose(id, data));
              }}
            />
          ) : (
            <Button title="Scan parent's close code" primary onPress={() => setScanning(true)} />
          )}
        </Card>
      )}

      {/* --- submit the log --- */}
      {s === 'closed' && (
        <Card>
          <H2>Session log</H2>
          <Text style={styles.label}>What did you cover?</Text>
          <TextInput style={styles.input} value={topics} onChangeText={setTopics} multiline />
          <Button
            title="Submit log"
            primary
            loading={busy}
            disabled={!topics}
            onPress={() => act(() => api.submitLog(id, { topicsCovered: topics, engagement: 3 }))}
          />
        </Card>
      )}

      {['logged', 'verified', 'settled'].includes(s) && (
        <Card>
          <Muted>Log submitted. This session is being settled.</Muted>
        </Card>
      )}
    </Screen>
  );
}
