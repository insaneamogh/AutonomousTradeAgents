import { useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useVetoLedger } from '@/hooks/useInsights';
import { formatMoney } from '../home/format';
import { PressScale, SlidingSegmentedControl } from './MotionPrimitives';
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
        ['Filled', c.executed, ink.accentPrimary],
        ['Loss avoided', c.lossAvoided, ink.mint],
        ['Gain missed', c.gainMissed, ink.rose],
        ['Flat', c.flat, ink.textSecondary],
        ['Unpriced', c.unpriced, ink.borderStrong],
        ['Held', c.held, ink.textTertiary],
        ['Pending', c.pending, ink.textPrimary],
        ['Declined', c.declined, ink.textSecondary],
        ['Expired', c.expired, ink.borderStrong],
        ['Other', c.other, ink.textTertiary],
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
      <View style={styles.headerRow}>
        <Text style={[type.title, styles.headerTitle, { color: ink.textPrimary }]}>
          Decision mix
        </Text>
        <View style={styles.toggleWrap}>
          <SlidingSegmentedControl<'US' | 'IN'>
            options={[
              { value: 'US', label: 'US' },
              { value: 'IN', label: 'IN' },
            ]}
            value={market}
            onChange={(m) => {
              setMarket(m);
              setPage(0);
              select('');
            }}
          />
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
                  <PressScale
                    key={label}
                    haptic="selection"
                    scaleTo={0.96}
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
                    style={[
                      styles.filter,
                      filter === label && { backgroundColor: ink.bgTileInset },
                    ]}
                  >
                    <View style={[styles.swatch, { backgroundColor: color }]} />
                    <Text
                      style={[
                        type.label,
                        styles.tabular,
                        { color: filter === label ? ink.accentPrimary : ink.textSecondary },
                      ]}
                    >
                      {count} {label}
                    </Text>
                  </PressScale>
                ),
            )}
          </View>

          {total > size && (
            <View style={styles.pagerRow}>
              <View style={styles.pagerButtons}>
                {[-1, 1].map((d) => {
                  const isDisabled = d < 0 ? !offset : offset + n >= total;
                  return (
                    <PressScale
                      key={d}
                      haptic="selection"
                      disabled={isDisabled}
                      accessibilityRole="button"
                      style={[
                        type.button,
                        styles.pagerBtn,
                        isDisabled && styles.pagerDisabled,
                        { backgroundColor: ink.bgTileInset },
                      ]}
                      onPress={() => setPage(offset / size + d)}
                    >
                      <Text style={[type.label, { color: ink.accentPrimary }]}>
                        {d < 0 ? 'Previous' : 'Next'}
                      </Text>
                    </PressScale>
                  );
                })}
              </View>
              <Text style={[type.label, styles.tabular, { color: ink.textSecondary }]}>
                {offset + 1}–{offset + n}
              </Text>
            </View>
          )}
        </>
      )}

      {isError ? (
        <PressScale
          haptic="light"
          accessibilityRole="button"
          onPress={() => void refetch()}
          style={styles.detail}
        >
          <Text style={[type.body, { color: ink.rose }]}>Couldn’t load outcomes · Retry</Text>
        </PressScale>
      ) : (
        <PressScale
          haptic="light"
          scaleTo={0.985}
          accessibilityRole="button"
          onPress={onPress}
          style={[styles.detail, { borderTopColor: ink.hairline }]}
        >
          <Text style={[type.label, styles.linkText, { color: ink.accentPrimary }]}>
            {isLoading
              ? 'Loading outcomes…'
              : (c ? total + ' decisions' : (data?.totalVetoes ?? 0) + ' blocked') +
                ' · 30 days · View ledger ↗'}
          </Text>
          {marked && (
            <>
              <Text style={[type.body, styles.tabular, { color: ink.textPrimary }]}>
                Hypothetical net impact · excluded from P&L · {formatMoney(avoided - missed, currency, 2)}
              </Text>
              <Text style={[type.label, styles.tabular, { color: ink.textSecondary }]}>
                {formatMoney(avoided, currency, 2)} avoided · {formatMoney(missed, currency, 2)}{' '}
                missed
              </Text>
            </>
          )}
        </PressScale>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 14 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerTitle: {
    flex: 1,
    minWidth: 0,
  },
  toggleWrap: {
    width: 120,
    flexShrink: 0,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 10,
    paddingVertical: 4,
  },
  cell: { width: '7.1428%', alignItems: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6 },
  dotMuted: { opacity: 0.15 },
  dotActive: { opacity: 1 },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 8,
    rowGap: 6,
  },
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 999,
    gap: 6,
  },
  swatch: { width: 9, height: 9, borderRadius: 5 },
  pagerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pagerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pagerBtn: {
    paddingHorizontal: 14,
  },
  pagerDisabled: {
    opacity: 0.45,
  },
  detail: {
    gap: 6,
    paddingTop: 12,
    paddingBottom: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  linkText: {
    fontWeight: '600',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
