import { Animated, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useAccount } from '@/hooks/useAccount';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useOpenPositions } from '@/hooks/usePositions';
import { useIsDemoSession } from '@/lib/demoSession';

import { GrossResult } from './GrossResult';
import { useInk, useReveal } from './style';

export function JournalCover() {
  const ink = useInk();
  const isDemo = useIsDemoSession();
  const sunrise = useReveal('journal', 540);

  const account = useAccount();
  const positions = useOpenPositions();
  const approvals = usePendingApprovals();

  const connected = account.data?.status === 'connected' ? account.data : null;
  const openCount = positions.isError
    ? undefined
    : positions.data?.filter((p) => p.status === 'open').length;
  const pendingCount = approvals.isError ? undefined : approvals.data?.length;

  const isLive = connected ? !connected.isPaper : false;
  const statusLabel = isDemo
    ? 'Demo · Paper'
    : connected
      ? connected.isPaper
        ? 'Paper'
        : 'Live'
      : account.isLoading
        ? 'Checking broker…'
        : 'No broker connected';

  const summary = buildSummary({
    isDemo,
    isLive,
    openCount,
    pendingCount,
    loadingPositions: positions.isLoading,
    loadingApprovals: approvals.isLoading,
  });

  const pillBg = isLive ? ink.roseSubtle : ink.bgTileInset;
  const pillText = isLive ? ink.rose : ink.textSecondary;

  return (
    <View style={[styles.cover, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Animated.View
          style={[
            styles.sun,
            {
              opacity: sunrise.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
              transform: [
                { translateY: sunrise.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) },
              ],
            },
          ]}
        >
          <Svg width={60} height={60} viewBox="0 0 82 82" aria-hidden>
            <Circle
              cx={41}
              cy={41}
              r={39}
              stroke={ink.accentPrimary}
              strokeOpacity={0.42}
              strokeWidth={1}
              fill="none"
            />
            <Circle cx={41} cy={41} r={28} fill={ink.accentPrimary} fillOpacity={0.92} />
          </Svg>
        </Animated.View>
      </View>

      <View style={styles.content}>
        <View style={styles.eyebrowRow}>
          <Text style={[styles.eyebrow, { color: ink.textSecondary }]}>MORROW</Text>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: pillBg,
                borderColor: ink.hairline,
              },
            ]}
          >
            <View
              style={[styles.statusDot, { backgroundColor: isLive ? ink.rose : ink.textTertiary }]}
            />
            <Text style={[styles.statusText, { color: pillText }]}>{statusLabel}</Text>
          </View>
        </View>

        <Text accessibilityRole="header" style={[styles.heading, { color: ink.textPrimary }]}>
          Journal
        </Text>

        <GrossResult />

        <Text style={[styles.summary, { color: ink.textSecondary }]} numberOfLines={2}>
          {summary}
        </Text>
      </View>
    </View>
  );
}

function buildSummary({
  isDemo,
  isLive,
  openCount,
  pendingCount,
  loadingPositions,
  loadingApprovals,
}: {
  isDemo: boolean;
  isLive: boolean;
  openCount: number | undefined;
  pendingCount: number | undefined;
  loadingPositions: boolean;
  loadingApprovals: boolean;
}): string {
  const modeWord = isLive ? 'live' : 'paper';
  if (loadingPositions && loadingApprovals) {
    return `Checking your ${modeWord} desk and open positions…`;
  }
  const openPart =
    openCount === undefined
      ? 'Holdings unavailable'
      : openCount === 0
        ? `No open ${modeWord} positions`
        : `Supervising ${openCount} open ${modeWord} position${openCount === 1 ? '' : 's'}`;
  const pendingPart =
    pendingCount === undefined
      ? 'approvals unavailable'
      : pendingCount === 0
        ? '0 waiting for approval'
        : `${pendingCount} waiting for approval`;
  return isDemo ? `${openPart} · ${pendingPart} (read-only demo)` : `${openPart} · ${pendingPart}`;
}

const styles = StyleSheet.create({
  cover: {
    overflow: 'hidden',
    borderRadius: 24,
    borderWidth: 1,
    minHeight: 168,
    paddingHorizontal: 22,
    paddingVertical: 20,
    justifyContent: 'center',
  },
  sun: { position: 'absolute', right: 14, top: 10 },
  content: { gap: 7, maxWidth: '100%' },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingRight: 54,
  },
  eyebrow: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
  },
  heading: {
    fontFamily: 'Newsreader',
    fontSize: 40,
    lineHeight: 44,
    letterSpacing: -1.4,
    paddingTop: 2,
  },
  summary: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 1,
  },
});
