import type { ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HeroHeadline } from '@/components/bento';
import { PressScale } from '@/components/daybook';
import { useInk } from '@/components/daybook/style';
import { MotionReveal } from '@/components/MotionReveal';

export function Page({ title, children }: { title: string; children: ReactNode }) {
  const router = useRouter();
  const ink = useInk();

  return (
    <SafeAreaView edges={['top']} style={[styles.canvas, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView
        contentContainerStyle={styles.page}
        showsVerticalScrollIndicator={false}
      >
        <PressScale
          haptic="selection"
          scaleTo={0.96}
          accessibilityRole="button"
          accessibilityLabel="Back to Settings"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))}
          containerStyle={styles.backContainer}
          style={[
            styles.back,
            { backgroundColor: ink.bgTile, borderColor: ink.hairline },
          ]}
        >
          <ArrowLeft size={17} color={ink.textSecondary} />
          <Text style={[styles.backLabel, { color: ink.textSecondary }]}>Settings</Text>
        </PressScale>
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
    paddingTop: 12,
    paddingBottom: 120,
    gap: 18,
  },
  backContainer: {
    alignSelf: 'flex-start',
  },
  back: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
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
