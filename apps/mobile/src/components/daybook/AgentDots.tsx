import { useState } from 'react';
import { StyleSheet, Animated, Pressable, Text, View } from 'react-native';
import { useVetoLedger } from '@/hooks/useInsights';
import { formatMoney } from '../home/format';
import { type, useInk, useReveal } from './style';

const size = 168;
export function AgentDots({ onPress }: { onPress: () => void }) {
  const ink = useInk();
  const [market, setMarket] = useState<'US' | 'IN'>('US');
  const [filter, select] = useState('');
  const [page, setPage] = useState(0);
  const { data, isLoading, isError, refetch } = useVetoLedger(30, market);
  const c = data?.decisionCounts;
  const groups: [string, number, string][] = c
    ? [
        ['Filled', c.executed, '#5479F4'],
        ['Loss avoided', c.lossAvoided, '#21A688'],
        ['Gain missed', c.gainMissed, '#EE8053'],
        ['Flat', c.flat, '#B9A5E6'],
        ['Unpriced', c.unpriced, '#927ACC'],
        ['Held', c.held, '#DCA12D'],
        ['Pending', c.pending, '#9698A4'],
        ['Declined', c.declined, '#D26793'],
        ['Expired', c.expired, '#8C7865'],
        ['Other', c.other, '#75A8B8'],
      ]
    : [];
  const total = c?.total ?? 0;
  const offset = Math.min(page * size, Math.max(0, Math.floor((total - 1) / size) * size));
  const n = Math.min(size, total - offset);
  const duration = 310 + Math.min(240, 8 * n);
  const sweep = useReveal(market + '-' + offset + '-' + total, duration, true);
  const currency = market === 'US' ? 'USD' : 'INR';
  const rules = Array.isArray(data?.rules) ? data.rules : [];
  const avoided = rules.reduce((v, r) => v + (r.lossAvoidedUsd ?? 0), 0);
  const missed = rules.reduce((v, r) => v + (r.upsideBlockedUsd ?? 0), 0);
  const marked = rules.some((r) => r.lossAvoidedUsd != null || r.upsideBlockedUsd != null);
  return (
    <View style={styles.section}>
      <View style={type.row}>
        <Text style={[type.title, { color: ink.textPrimary }]}>Decision mix</Text>
        <View style={styles.tabs}>
          {(['US', 'IN'] as const).map((m) => (
            <Pressable
              key={m}
              accessibilityRole="button"
              accessibilityState={{ selected: m === market }}
              onPress={() => {
                setMarket(m);
                setPage(0);
                select('');
              }}
              style={[
                type.button,
                styles.tab,
                { backgroundColor: m === market ? ink.bgTileInset : undefined },
              ]}
            >
              <Text
                style={[
                  type.label,
                  { color: m === market ? ink.accentPrimary : ink.textSecondary },
                ]}
              >
                {m}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      {n > 0 && (
        <>
          <View accessible={false} style={styles.grid}>
            {Array.from({ length: n }, (_, i) => {
              let rank = offset + i;
              const group = groups.find(([, count]) => (rank -= count) < 0);
              if (!group) return null;
              const [label, , color] = group;
              const scale = sweep.interpolate({
                inputRange: [
                  Math.min(i * 8, 240) / duration,
                  (Math.min(i * 8, 240) + 310) / duration,
                ],
                outputRange: [0, 1],
                extrapolate: 'clamp',
              });
              return (
                <View key={i} style={styles.cell}>
                  <Animated.View
                    style={[
                      styles.dot,
                      filter && filter !== label ? styles.dotMuted : styles.dotActive,
                      { backgroundColor: color, transform: [{ scale }] },
                    ]}
                  />
                </View>
              );
            })}
          </View>
          <View style={styles.legend}>
            {groups.map(
              ([label, count, color]) =>
                count > 0 && (
                  <Pressable
                    key={label}
                    accessibilityRole="button"
                    accessibilityState={{ selected: filter === label }}
                    onPress={() => {
                      select(filter === label ? '' : label);
                      const before = groups
                        .slice(
                          0,
                          groups.findIndex((g) => g[0] === label),
                        )
                        .reduce((s, g) => s + g[1], 0);
                      setPage(filter === label ? 0 : Math.floor(before / size));
                    }}
                    style={[type.row, styles.filter]}
                  >
                    <View style={[styles.swatch, { backgroundColor: color }]} />
                    <Text
                      style={[
                        type.label,
                        { color: filter === label ? ink.accentPrimary : ink.textSecondary },
                      ]}
                    >
                      {count} {label}
                    </Text>
                  </Pressable>
                ),
            )}
          </View>
          {total > size && (
            <View style={type.row}>
              {[-1, 1].map((d) => (
                <Pressable
                  key={d}
                  disabled={d < 0 ? !offset : offset + n >= total}
                  style={type.button}
                  onPress={() => setPage(offset / size + d)}
                >
                  <Text style={{ color: ink.accentPrimary }}>{d < 0 ? 'Previous' : 'Next'}</Text>
                </Pressable>
              ))}
              <Text style={{ color: ink.textSecondary }}>
                {offset + 1}–{offset + n}
              </Text>
            </View>
          )}
        </>
      )}
      {isError ? (
        <Pressable onPress={() => void refetch()}>
          <Text style={[type.body, { color: ink.rose }]}>Couldn’t load outcomes · Retry</Text>
        </Pressable>
      ) : (
        <Pressable accessibilityRole="button" onPress={onPress} style={styles.detail}>
          <Text style={[type.label, { color: ink.accentPrimary }]}>
            {isLoading
              ? 'Loading outcomes…'
              : (c ? total + ' decisions' : (data?.totalVetoes ?? 0) + ' blocked') +
                ' · 30 days · View ledger ↗'}
          </Text>
          {marked && (
            <>
              <Text style={[type.body, { color: ink.textPrimary }]}>
                Hypothetical net impact · excluded from P&L · {formatMoney(avoided - missed, currency, 2)}
              </Text>
              <Text style={[type.label, { color: ink.textSecondary }]}>
                {formatMoney(avoided, currency, 2)} avoided · {formatMoney(missed, currency, 2)}{' '}
                missed
              </Text>
            </>
          )}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12 },
  tabs: { flexDirection: 'row' },
  tab: { paddingHorizontal: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  cell: { width: '7.1428%', alignItems: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6 },
  dotMuted: { opacity: 0.15 },
  dotActive: { opacity: 1 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14 },
  filter: { minHeight: 44, gap: 5 },
  swatch: { width: 9, height: 9, borderRadius: 6 },
  detail: { gap: 7, paddingVertical: 8 },
});
