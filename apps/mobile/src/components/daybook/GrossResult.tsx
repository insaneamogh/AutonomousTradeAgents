import { Animated, StyleSheet, Text } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { formatMoney, type Currency } from '../home/format';
import { useInk, useReveal } from './style';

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
        { opacity: refresh.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
      ]}
    >
      {data.brokers.map(({ broker, currency, profitWindow: w }) => {
        if (!w) return null;
        const positive = w.realizedPnl > 0;
        const negative = w.realizedPnl < 0;
        const sign = positive ? '+' : negative ? '−' : '';
        const tone = positive ? ink.mint : negative ? ink.rose : ink.textPrimary;
        const formatted = `${sign}${formatMoney(Math.abs(w.realizedPnl), currency, 2)}`;

        return (
          <Text
            key={broker}
            accessibilityLabel={`${formatted} realized profit and loss, ${w.completedTrades} closed in 24 hours, ${currency}`}
            style={[styles.line, { color: ink.textSecondary }]}
          >
            <Text style={[styles.figure, { color: tone }]}>{formatted}</Text>
            <Text style={[styles.meta, { color: ink.textSecondary }]}>
              {' '}
              realized · {w.completedTrades} closed · 24h {currency}
            </Text>
          </Text>
        );
      })}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  result: { gap: 4 },
  line: { fontFamily: 'Figtree', fontSize: 15, lineHeight: 22 },
  figure: {
    fontFamily: 'Figtree',
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  meta: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
    fontVariant: ['tabular-nums'],
  },
});
