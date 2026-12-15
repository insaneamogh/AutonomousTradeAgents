import { useRouter } from 'expo-router';
import { Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { OperationsConsole } from '@/components/daybook/OperationsConsole';
import { type, useInk } from '@/components/daybook/style';
import { useTradingMode } from '@/hooks/useTradingMode';
import { goBack } from '@/lib/navigation';

export default function AdminScreen() {
  const ink = useInk();
  const router = useRouter();
  const mode = useTradingMode();
  // Display gate only; every /admin endpoint enforces require_admin on the server.
  const state = mode.isLoading ? 'loading' : mode.data?.isAdmin ? 'admin' : 'denied';
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: ink.bgCanvas }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 64, gap: 14, maxWidth: 1280, width: '100%', alignSelf: 'center' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => goBack(router)}
          style={{ minHeight: 44, justifyContent: 'center' }}
        >
          <Text style={[type.label, { color: ink.textSecondary }]}>← Back</Text>
        </Pressable>
        <Text accessibilityRole="header" style={[type.title, { color: ink.textPrimary }]}>
          Operations
        </Text>
        {state === 'loading' && <Text style={[type.label, { color: ink.textSecondary }]}>Checking access…</Text>}
        {state === 'denied' && <Text style={[type.body, { color: ink.textPrimary }]}>This page is not available.</Text>}
        {state === 'admin' && <OperationsConsole />}
      </ScrollView>
    </SafeAreaView>
  );
}
