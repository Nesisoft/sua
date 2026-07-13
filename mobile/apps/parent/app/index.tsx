import { ActivityIndicator, View } from 'react-native';
import { Redirect } from 'expo-router';
import { colors, useAuth } from '@sua/mobile-core';

/** Entry gate: wait for hydration, then route to the app, login, or first-run welcome. */
export default function Index() {
  const hydrated = useAuth((s) => s.hydrated);
  const session = useAuth((s) => s.session);
  const welcomeSeen = useAuth((s) => s.welcomeSeen);

  if (!hydrated) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.brand }}>
        <ActivityIndicator color={colors.brandInk} size="large" />
      </View>
    );
  }
  if (session) return <Redirect href="/(tabs)" />;
  return <Redirect href={welcomeSeen ? '/(auth)/login' : '/(auth)/welcome'} />;
}
