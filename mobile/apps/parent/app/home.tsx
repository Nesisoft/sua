import { router } from 'expo-router';
import { Button, Card, H1, Muted, Screen, useAuth } from '@sua/mobile-core';

/** Placeholder home — the full Parent journey (discovery → booking → sessions →
 *  progress) is the next UI slice. This screen proves the shared core drives a
 *  second app. */
export default function Home() {
  const logout = useAuth((s) => s.logout);

  async function signOut() {
    await logout();
    router.replace('/login');
  }

  return (
    <Screen>
      <Card>
        <H1>Akwaaba 👋</H1>
        <Muted>
          You’re signed in to Sua Parent. Discovery, booking, session check-in, and monthly progress
          summaries are coming in the next release.
        </Muted>
      </Card>
      <Button title="Sign out" onPress={signOut} />
    </Screen>
  );
}
