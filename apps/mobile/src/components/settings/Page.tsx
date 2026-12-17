import type { ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScrollView, Pressable, Text } from 'react-native';
import { HeroHeadline } from '@/components/bento';
import { MotionReveal } from '@/components/MotionReveal';
export function Page({ title, children }: { title: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="px-5 pb-20 pt-3 gap-4">
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] justify-center"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))}
        >
          <Text className="font-sans text-text-secondary dark:text-text-secondary-dark">
            ← Settings
          </Text>
        </Pressable>
        <MotionReveal>
          <HeroHeadline>{title}</HeroHeadline>
        </MotionReveal>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
