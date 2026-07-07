import { ActivityIndicator, View } from 'react-native';
import { Redirect } from 'expo-router';
import { colors, useAuth } from '@sua/mobile-core';

/** Entry gate: wait for hydration, then route to the app or login. */
export default function Index() {
  const hydrated = useAuth((s) => s.hydrated);
  const session = useAuth((s) => s.session);

  if (!hydrated) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.brand }}>
        <ActivityIndicator color={colors.brandInk} size="large" />
      </View>
    );
  }
  return <Redirect href={session ? '/(tabs)' : '/(auth)/login'} />;
}
