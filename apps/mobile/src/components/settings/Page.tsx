import type { ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HeroHeadline } from '@/components/bento';
import { useInk } from '@/components/daybook/style';
import { MotionReveal } from '@/components/MotionReveal';

export function Page({ title, children }: { title: string; children: ReactNode }) {
  const router = useRouter();
  const ink = useInk();

  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView contentContainerStyle={styles.page}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Settings"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))}
          style={({ pressed }) => [styles.back, { opacity: pressed ? 0.65 : 1 }]}
        >
          <ArrowLeft size={17} color={ink.textSecondary} />
          <Text style={[styles.backLabel, { color: ink.textSecondary }]}>Settings</Text>
        </Pressable>
        <MotionReveal>
          <HeroHeadline>{title}</HeroHeadline>
        </MotionReveal>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1 },
  page: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 72,
    gap: 16,
  },
  back: {
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backLabel: {
    fontFamily: 'Figtree',
    fontSize: 15,
    fontWeight: '500',
  },
});
