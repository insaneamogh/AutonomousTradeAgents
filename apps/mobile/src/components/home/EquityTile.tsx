// Equity today. Mock data must never look real: with no active broker
// connection the tile says so and points to Settings instead of a number.

import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { ErrorState, HapticPressable, Skeleton, cn } from '@app/ui';

import { useAccount } from '@/hooks/useAccount';
import { useBrokerConnections } from '@/hooks/useBrokerConnections';

import { formatMoney } from './format';

export function EquityTile() {
  const router = useRouter();
  const conns = useBrokerConnections();
  const account = useAccount();

  const noBroker = conns.data != null && !conns.data.some((c) => c.status === 'active');
  if (noBroker) {
    return (
      <HapticPressable
        haptic="light"
        onPress={() => router.push('/settings')}
        accessibilityRole="button"
        accessibilityLabel="Connect a broker in Settings"
        testID="equity-no-broker"
      >
        <View className="gap-1.5 py-2">
          <Text className="font-sans text-[12px] font-semibold uppercase tracking-[0.6px] text-text-tertiary dark:text-text-tertiary-dark">
            Equity today
          </Text>
          <Text className="font-serif text-[26px] leading-[31px] text-text-primary dark:text-text-primary-dark">
            No broker connected
          </Text>
          <Text className="font-sans text-[13px] leading-[19px] text-text-secondary dark:text-text-secondary-dark">
            Connect one in Settings to see your real equity. Nothing here is a live number until you
            do.
          </Text>
          <Text className="font-sans text-[13px] font-semibold text-accent-text dark:text-accent-text-dark">
            Open Settings →
          </Text>
        </View>
      </HapticPressable>
    );
  }

  if (account.isLoading || conns.isLoading) {
    return (
      <View className="gap-2 py-2">
        <Text className="font-sans text-[12px] font-semibold uppercase tracking-[0.6px] text-text-tertiary dark:text-text-tertiary-dark">
          Equity today
        </Text>
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-4 w-28" />
      </View>
    );
  }
  if (account.isError || !account.data) {
    return (
      <View className="py-2">
        <ErrorState
          title="Account unavailable"
          description="The agent server isn't reachable. Make sure the API is running."
          onRetry={() => account.refetch()}
        />
      </View>
    );
  }

  const a = account.data;
  if (a.snapshotPending) {
    return (
      <View className="py-2">
        <Text className="font-sans text-[13px] font-medium text-text-secondary dark:text-text-secondary-dark">
          Waiting for first broker sync
        </Text>
      </View>
    );
  }

  const cur = a.currency ?? 'USD';
  const positive = a.todayPnl > 0;
  const negative = a.todayPnl < 0;
  const sign = positive ? '+' : negative ? '−' : '';

  return (
    <View className="gap-1 py-2">
      <Text className="font-sans text-[12px] font-semibold uppercase tracking-[0.6px] text-text-tertiary dark:text-text-tertiary-dark">
        Equity today · {a.brokerName} {a.isPaper ? 'paper' : 'live'}
      </Text>
      <Text
        className="font-mono text-[34px] font-semibold leading-[40px] text-text-primary dark:text-text-primary-dark"
        style={styles.value}
        testID="equity-value"
      >
        {formatMoney(a.equity, cur)}
      </Text>
      <Text
        className={cn(
          'font-mono text-[14px] font-medium',
          positive
            ? 'text-mint dark:text-mint-dark'
            : negative
              ? 'text-rose dark:text-rose-dark'
              : 'text-text-secondary dark:text-text-secondary-dark',
        )}
        style={styles.tabular}
      >
        {sign}
        {formatMoney(Math.abs(a.todayPnl), cur)} · {sign}
        {Math.abs(a.todayPnlPct).toFixed(1)}% today ({cur})
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  value: { fontVariant: ['tabular-nums'], letterSpacing: -1.0 },
  tabular: { fontVariant: ['tabular-nums'] },
});
