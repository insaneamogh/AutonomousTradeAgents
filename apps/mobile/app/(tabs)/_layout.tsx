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
