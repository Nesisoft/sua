import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import {
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
} from '@expo-google-fonts/bricolage-grotesque';
import {
  HankenGrotesk_400Regular,
  HankenGrotesk_500Medium,
  HankenGrotesk_600SemiBold,
  HankenGrotesk_700Bold,
} from '@expo-google-fonts/hanken-grotesk';
import { SuaProvider, useAuth } from '@sua/mobile-core';
import { runtime } from '../src/runtime';

void SplashScreen.preventAutoHideAsync();

/**
 * The root layout must ALWAYS render a navigator. Fonts (Bricolage Grotesque +
 * Hanken Grotesk, per the prototype) load under the theme's family names; the
 * splash stays up until they're ready.
 */
function RootNav() {
  const hydrate = useAuth((s) => s.hydrate);
  const [fontsLoaded] = useFonts({
    'Bricolage-Bold': BricolageGrotesque_700Bold,
    'Bricolage-Semibold': BricolageGrotesque_600SemiBold,
    'Hanken-Regular': HankenGrotesk_400Regular,
    'Hanken-Medium': HankenGrotesk_500Medium,
    'Hanken-Semibold': HankenGrotesk_600SemiBold,
    'Hanken-Bold': HankenGrotesk_700Bold,
  });

  useEffect(() => {
    void hydrate();
  }, [hydrate]);
  useEffect(() => {
    if (fontsLoaded) void SplashScreen.hideAsync();
  }, [fontsLoaded]);

  return <Stack screenOptions={{ headerShown: false }} />;
}

export default function RootLayout() {
  return (
    <SuaProvider runtime={runtime}>
      <RootNav />
      <StatusBar style="dark" />
    </SuaProvider>
  );
}
