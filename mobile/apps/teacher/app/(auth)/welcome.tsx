import { View } from 'react-native';
import { router } from 'expo-router';
import { AuthBrand, Button, Carousel, Screen, useAuth, type CarouselSlide } from '@sua/mobile-core';

const SLIDES: CarouselSlide[] = [
  {
    icon: 'shield-check',
    title: 'Get verified once',
    body: 'Complete a one-time ID, certificate and reference check to go live as a trusted Sua tutor.',
  },
  {
    icon: 'account-search',
    title: 'Get discovered',
    body: 'Set your subjects, rates and weekly availability — families near you book you directly.',
  },
  {
    icon: 'cash-multiple',
    title: 'Get paid, reliably',
    body: 'Escrow-backed pay lands in your wallet after every verified session. Withdraw to MoMo anytime.',
  },
];

export default function Welcome() {
  const markWelcomeSeen = useAuth((s) => s.markWelcomeSeen);

  function go(path: '/(auth)/login' | '/(auth)/register') {
    void markWelcomeSeen();
    router.replace(path);
  }

  return (
    <Screen contentStyle={{ gap: 28 }}>
      <View style={{ alignItems: 'center', paddingTop: 8 }}>
        <AuthBrand size={52} />
      </View>
      <Carousel slides={SLIDES} />
      <View style={{ gap: 10 }}>
        <Button title="Create an account" primary icon="arrow-right" onPress={() => go('/(auth)/register')} />
        <Button title="I already have an account" tone="ghost" onPress={() => go('/(auth)/login')} />
      </View>
    </Screen>
  );
}
