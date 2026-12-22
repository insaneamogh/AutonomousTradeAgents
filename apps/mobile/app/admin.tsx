import { useRouter } from 'expo-router';
import { StyleSheet, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { OperationsConsole } from '@/components/daybook/OperationsConsole';
import { type, useInk } from '@/components/daybook/style';
import { useTradingMode } from '@/hooks/useTradingMode';
import { goBack } from '@/lib/navigation';
import { PressScale } from '@app/ui/press';

export default function AdminScreen() {
  const ink = useInk();
  const router = useRouter();
  const mode = useTradingMode();
  // Display gate only; every /admin endpoint enforces require_admin on the server.
  const state = mode.isLoading ? 'loading' : mode.data?.isAdmin ? 'admin' : 'denied';
  return (
    <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView contentContainerStyle={styles.container}>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => goBack(router)}
          style={styles.back}
        >
          <Text style={[type.label, { color: ink.textSecondary }]}>← Back</Text>
        </PressScale>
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

const styles = StyleSheet.create({
  root: { flex: 1 },
  back: { minHeight: 44, justifyContent: 'center' },
  container: { padding: 20, paddingBottom: 64, gap: 14, maxWidth: 1280, width: '100%', alignSelf: 'center' },
});
