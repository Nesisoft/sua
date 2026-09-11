import { type ColorValue } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';
import { colors, fonts, useAuth, useConversations, useNotifications } from '@sua/mobile-core';

type IconName = keyof typeof MaterialCommunityIcons.glyphMap;

const tab = (active: IconName, inactive: IconName) =>
  function TabIcon({ color, focused, size }: { color: ColorValue; focused: boolean; size: number }) {
    return <MaterialCommunityIcons name={focused ? active : inactive} color={color as string} size={size ?? 24} />;
  };

export default function TabsLayout() {
  const hydrated = useAuth((s) => s.hydrated);
  const session = useAuth((s) => s.session);
  // Wait for hydration before deciding. `session` is null until the stored one
  // is read, so acting on it early is a claim made from absent data: a cold
  // start deep-linked straight into a tab (a notification, a shared link, a web
  // reload) redirected a signed-in user to the login screen. The entry route
  // already waits this way; this layout is reachable without going through it.
  if (!hydrated) return null;
  if (!session) return <Redirect href="/(auth)/login" />;
  // Data hooks live in AuthedTabs so they never fire before authentication.
  return <AuthedTabs />;
}

function AuthedTabs() {
  const conversations = useConversations();
  const notifications = useNotifications();
  const unread =
    (conversations.data ?? []).reduce((n, c) => n + c.unreadCount, 0) +
    (notifications.data ?? []).filter((n) => n.status !== 'read').length;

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
      <Tabs.Screen
        name="inbox"
        options={{
          title: 'Inbox',
          tabBarIcon: tab('inbox', 'inbox-outline'),
          tabBarBadge: unread > 0 ? unread : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.danger, color: '#fff', fontSize: 10, fontFamily: fonts.semibold },
        }}
      />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tab('account-circle', 'account-circle-outline') }} />
      {/* Find is a Home hero action, not a permanent tab (acquisition-phase). Hidden from the bar. */}
      <Tabs.Screen name="find" options={{ href: null, title: 'Find' }} />
    </Tabs>
  );
}
