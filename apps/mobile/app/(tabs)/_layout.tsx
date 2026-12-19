import { Tabs } from 'expo-router';
import {
  Orbit,
  History,
  ClipboardCheck,
  BookOpen,
  Settings as SettingsIcon,
} from 'lucide-react-native';
import { TabDock } from '@/components/TabDock';
import { useInk } from '@/components/daybook/style';

export default function TabsLayout() {
  const pal = useInk();
  return (
    <Tabs
      tabBar={(props) => <TabDock {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: pal.bgCanvas },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Journal',
          tabBarIcon: ({ color, size, focused }) => (
            <BookOpen color={color} size={size} strokeWidth={focused ? 2.25 : 1.75} />
          ),
        }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: 'Ledger',
          tabBarIcon: ({ color, size, focused }) => (
            <History color={color} size={size} strokeWidth={focused ? 2.25 : 1.75} />
          ),
        }}
      />
      <Tabs.Screen
        name="strategies"
        options={{
          title: 'Agents',
          tabBarIcon: ({ color, size, focused }) => (
            <Orbit color={color} size={size} strokeWidth={focused ? 2.25 : 1.75} />
          ),
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: 'Review',
          tabBarIcon: ({ color, size, focused }) => (
            <ClipboardCheck color={color} size={size} strokeWidth={focused ? 2.25 : 1.75} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size, focused }) => (
            <SettingsIcon color={color} size={size} strokeWidth={focused ? 2.25 : 1.75} />
          ),
        }}
      />
    </Tabs>
  );
}
