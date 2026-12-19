import { Text, View } from 'react-native';

import { cn } from '@app/ui';

import { useAccount } from '@/hooks/useAccount';
import { useTradingMode } from '@/hooks/useTradingMode';
import { useRegime } from '@/lib/regime';

const REGIME_DOT = {
  bull: 'bg-mint dark:bg-mint-dark',
  bear: 'bg-rose dark:bg-rose-dark',
  neutral: 'bg-text-tertiary dark:text-text-tertiary-dark',
} as const;

const REGIME_TEXT = {
  bull: 'text-mint dark:text-mint-dark',
  bear: 'text-rose dark:text-rose-dark',
  neutral: 'text-text-secondary dark:text-text-secondary-dark',
} as const;

/**
 * Calm single-line status indicator for regime, broker mode, and live safety alert.
 * Reserving filled pills solely for the active LIVE TRADING ON warning keeps
 * the header quiet and scannable.
 */
export function ModeBadges() {
  const account = useAccount();
  const mode = useTradingMode();
  const { regime, label, loading } = useRegime();
  const connected = account.data?.status === 'connected' ? account.data : null;
  const liveOn = mode.data?.mode === 'live';

  if (loading && !connected && !liveOn) return null;

  return (
    <View className="flex-row flex-wrap items-center gap-x-2.5 gap-y-1.5">
      {loading ? null : (
        <View className="flex-row items-center gap-1.5">
          <View className={cn('h-1.5 w-1.5 rounded-full', REGIME_DOT[regime])} />
          <Text
            className={cn(
              'font-sans text-[12px] font-semibold tracking-[0.2px]',
              REGIME_TEXT[regime],
            )}
          >
            {label}
          </Text>
        </View>
      )}
      {!loading && connected ? (
        <Text className="font-sans text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
          ·
        </Text>
      ) : null}
      {connected ? (
        <Text className="font-sans text-[12px] font-medium text-text-secondary dark:text-text-secondary-dark">
          {connected.brokerName} · {connected.isPaper ? 'Paper' : 'Live'}
        </Text>
      ) : null}
      {liveOn ? (
        <View className="rounded-full bg-rose-subtle px-2.5 py-0.5 dark:bg-rose-subtle-dark">
          <Text className="font-sans text-[11px] font-semibold tracking-[0.3px] text-rose dark:text-rose-dark">
            LIVE TRADING ON
          </Text>
        </View>
      ) : null}
    </View>
  );
}
