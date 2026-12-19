import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { HapticPressable, cn } from '@app/ui';

import { useTradingMode } from '@/hooks/useTradingMode';

/** Paper vs live. Hidden on servers without the endpoint. */
export function TradingModeTile() {
  const router = useRouter();
  const { data, isError } = useTradingMode();
  if (isError || !data) return null;
  const live = data.mode === 'live';

  return (
    <HapticPressable
      haptic="light"
      onPress={() => router.push('/settings')}
      accessibilityRole="button"
      accessibilityLabel={`Trading mode ${data.mode}. Open Settings`}
      testID="trading-mode-tile"
    >
      <View className="min-h-[44px] flex-row items-center justify-between border-t border-hairline py-2.5 dark:border-hairline-dark">
        <View className="flex-row items-center gap-2">
          <Text className="font-sans text-[12px] font-semibold uppercase tracking-[0.6px] text-text-tertiary dark:text-text-tertiary-dark">
            Mode
          </Text>
          <View
            className={cn(
              'h-2 w-2 rounded-full',
              live ? 'bg-rose dark:bg-rose-dark' : 'bg-text-tertiary dark:bg-text-tertiary-dark',
            )}
          />
          <Text
            className={cn(
              'font-sans text-[14px] font-semibold tracking-[0.3px]',
              live
                ? 'text-rose dark:text-rose-dark'
                : 'text-text-primary dark:text-text-primary-dark',
            )}
          >
            {live ? 'LIVE' : 'PAPER'}
          </Text>
        </View>
        <Text className="font-sans text-[13px] font-medium text-accent-text dark:text-accent-text-dark">
          Settings →
        </Text>
      </View>
    </HapticPressable>
  );
}
