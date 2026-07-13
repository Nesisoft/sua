import { type ColorValue } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';
import { colors, fonts, useAuth } from '@sua/mobile-core';

type IconName = keyof typeof MaterialCommunityIcons.glyphMap;

const tab = (active: IconName, inactive: IconName) =>
  function TabIcon({ color, focused, size }: { color: ColorValue; focused: boolean; size: number }) {
    return <MaterialCommunityIcons name={focused ? active : inactive} color={color as string} size={size ?? 24} />;
  };

export default function TabsLayout() {
  const session = useAuth((s) => s.session);
  if (!session) return <Redirect href="/(auth)/login" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.faint,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border, paddingTop: 6 },
        tabBarLabelStyle: { fontFamily: fonts.semibold, fontSize: 11, marginTop: 2 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tab('home-variant', 'home-variant-outline') }} />
      <Tabs.Screen name="sessions" options={{ title: 'Sessions', tabBarIcon: tab('calendar-clock', 'calendar-clock-outline') }} />
      <Tabs.Screen name="wallet" options={{ title: 'Wallet', tabBarIcon: tab('shield-check', 'shield-check-outline') }} />
      <Tabs.Screen name="chat" options={{ title: 'Chat', tabBarIcon: tab('message-text', 'message-text-outline') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tab('account-circle', 'account-circle-outline') }} />
      {/* Find is now a Home hero action, not a permanent tab (acquisition-phase). Hidden from the bar. */}
      <Tabs.Screen name="find" options={{ href: null, title: 'Find' }} />
    </Tabs>
  );
}
