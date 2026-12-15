import { Tabs } from 'expo-router';
import {
  Orbit,
  History,
  ClipboardCheck,
  BookOpen,
  Settings as SettingsIcon,
} from 'lucide-react-native';
import { useColorScheme } from 'nativewind';

import { palette } from '@app/ui';

import { useIsWide } from '@/lib/layout';

export default function TabsLayout() {
  // NativeWind's hook (not react-native's) so the tab-bar chrome follows the
  // in-app Appearance override, not just the OS scheme.
  const { colorScheme } = useColorScheme();
  const pal = palette[colorScheme ?? 'dark'];
  // At the wide breakpoint the persistent rail (AppShell) replaces the bar.
  const wide = useIsWide();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: pal.accentPrimary,
        tabBarInactiveTintColor: pal.textSecondary,
        tabBarLabelStyle: { fontFamily: 'Figtree', fontSize: 12 },
        tabBarStyle: {
          display: wide ? 'none' : 'flex',
          backgroundColor: pal.bgCanvas,
          borderTopColor: pal.hairline,
          borderTopWidth: 1,
          elevation: 0,
        },
        tabBarAllowFontScaling: false,
        headerStyle: { backgroundColor: pal.bgCanvas },
        headerTitleStyle: { color: pal.textPrimary, fontWeight: '600' },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: pal.bgCanvas },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Journal',
          tabBarIcon: ({ color, size }) => <BookOpen color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: 'Ledger',
          tabBarIcon: ({ color, size }) => <History color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="strategies"
        options={{
          title: 'Agents',
          tabBarIcon: ({ color, size }) => <Orbit color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: 'Review',
          tabBarIcon: ({ color, size }) => <ClipboardCheck color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size }) => <SettingsIcon color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}
