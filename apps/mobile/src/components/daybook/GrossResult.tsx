import { StyleSheet, Animated, Text } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { formatMoney, type Currency } from '../home/format';
import { useInk, useReveal, type } from './style';

interface Summary {
  brokers: {
    broker: string;
    currency: Currency;
    profitWindow?: { realizedPnl: number; completedTrades: number } | null;
  }[];
}
export function GrossResult() {
  const user = useAuthStore((s) => s.user?.userId);
  const ink = useInk();
  const { data } = useQuery({
    queryKey: ['portfolio', 'gross', user, 1],
    queryFn: ({ signal }) => request<Summary>('/api/v1/portfolio/summary?windowDays=1', { signal }),
    enabled: !!user,
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });
  const refresh = useReveal(
    JSON.stringify(data?.brokers.map((b) => b.profitWindow?.realizedPnl)),
    200,
  );
  if (!data?.brokers.some((b) => b.profitWindow)) return null;
  return (
    <Animated.View
      style={[
        styles.result,
        { opacity: refresh.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1] }) },
      ]}
    >
      {data.brokers.map(
        ({ broker, currency, profitWindow: w }) =>
          w && (
            <Text key={broker} style={[type.label, { color: ink.textSecondary }]}>
              <Text
                style={[styles.figure, { color: w.realizedPnl < 0 ? ink.rose : ink.accentPrimary }]}
              >
                {w.realizedPnl > 0 ? '+' : ''}
                {formatMoney(w.realizedPnl, currency, 2)} realized P&amp;L
              </Text>{' '}
              · {w.completedTrades} closed · 24h
            </Text>
          ),
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  result: { gap: 4 },
  figure: { fontFamily: 'Figtree' },
});
