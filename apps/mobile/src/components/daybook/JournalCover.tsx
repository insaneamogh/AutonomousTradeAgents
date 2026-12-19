import { useId } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { useAccount } from '@/hooks/useAccount';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useOpenPositions } from '@/hooks/usePositions';
import { useIsDemoSession } from '@/lib/demoSession';

import { GrossResult } from './GrossResult';
import { useInk, useIsDark, useReveal } from './style';

/**
 * Editorial Journal masthead.
 *
 * Communicates what Morrow is doing right now in one crisp glance:
 * broker/mode status, 24h realized P&L (with currency and window), and a
 * calm 1-line supervision summary. All colors derive strictly from
 * `palette[mode]` tokens so contrast stays guaranteed in both themes.
 * The twin ridgelines and rising sun remain purely decorative.
 */
export function JournalCover() {
  const dark = useIsDark();
  const ink = useInk();
  const isDemo = useIsDemoSession();
  const id = 'sky' + useId().replace(/[^a-z0-9]/gi, '');
  const sunrise = useReveal('journal', 520);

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
      ? `${connected.brokerName} · ${connected.isPaper ? 'Paper' : 'Live'}`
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

  return (
    <View
      style={[
        styles.cover,
        {
          backgroundColor: ink.bgSurface,
          borderColor: ink.hairline,
        },
      ]}
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" aria-hidden>
          <Defs>
            <LinearGradient id={id + 'wash'} x1="0%" x2="100%" y1="100%" y2="0%">
              <Stop offset="0" stopColor={ink.bgSurface} stopOpacity={1} />
              <Stop offset="0.58" stopColor={ink.bgSurfaceMuted} stopOpacity={dark ? 0.55 : 0.72} />
              <Stop offset="1" stopColor={ink.warning} stopOpacity={dark ? 0.12 : 0.09} />
            </LinearGradient>
          </Defs>
          <Rect height="100%" width="100%" fill={`url(#${id}wash)`} />
        </Svg>
        <Animated.View
          style={[
            styles.sun,
            {
              opacity: sunrise.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1] }),
              transform: [
                { translateY: sunrise.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
              ],
            },
          ]}
        >
          <Svg width={84} height={84} aria-hidden>
            <Circle
              cx={42}
              cy={42}
              r={40}
              stroke={ink.warning}
              strokeOpacity={dark ? 0.24 : 0.2}
              strokeWidth={1}
              fill="none"
            />
            <Circle
              cx={42}
              cy={42}
              r={30}
              fill={ink.warning}
              fillOpacity={dark ? 0.26 : 0.18}
            />
          </Svg>
        </Animated.View>
        <View style={styles.ridges}>
          <Svg
            width="100%"
            height="100%"
            viewBox="0 0 520 110"
            preserveAspectRatio="none"
            aria-hidden
          >
            <Path
              d="M0 110 Q90 105 190 67 T345 55 Q395 82 457 34 T540 11V112H0Z"
              fill={ink.accentPrimary}
              fillOpacity={dark ? 0.12 : 0.07}
            />
            <Path
              d="M45 110 Q110 78 213 89 T395 61 Q447 35 521 50V111H45Z"
              fill={ink.accentPrimary}
              fillOpacity={dark ? 0.18 : 0.11}
            />
            {Array.from({ length: 8 }, (_, i) => (
              <Path
                key={i}
                d={`M65 ${110 + i * 5} Q130 ${82 + i * 5} 220 ${93 + i * 5} T400 ${65 + i * 5} Q447 ${41 + i * 5} 521 ${56 + i * 5}`}
                fill="none"
                stroke={ink.textPrimary}
                strokeOpacity={dark ? 0.07 : 0.05}
                strokeWidth={0.8}
              />
            ))}
          </Svg>
        </View>
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} aria-hidden>
          <Defs>
            <LinearGradient id={id + 'fade'} x1="0%" x2="82%" y1="0%" y2="0%">
              <Stop offset="0.48" stopColor={ink.bgSurface} stopOpacity={1} />
              <Stop offset="0.78" stopColor={ink.bgSurface} stopOpacity={0.78} />
              <Stop offset="1" stopColor={ink.bgSurface} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect height="100%" width="100%" fill={`url(#${id}fade)`} />
        </Svg>
      </View>

      <View style={styles.content}>
        <View style={styles.eyebrowRow}>
          <Text style={[styles.eyebrow, { color: ink.textTertiary }]}>MORROW</Text>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: isLive ? ink.roseSubtle : ink.bgSurfaceMuted,
                borderColor: isLive ? ink.rose : ink.hairline,
              },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: isLive
                    ? ink.rose
                    : connected
                      ? ink.mint
                      : ink.textTertiary,
                },
              ]}
            />
            <Text
              style={[
                styles.statusText,
                { color: isLive ? ink.rose : ink.textSecondary },
              ]}
            >
              {statusLabel}
            </Text>
          </View>
        </View>

        <Text
          accessibilityRole="header"
          style={[styles.heading, { color: ink.textPrimary }]}
        >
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
      ? `Holdings unavailable`
      : openCount === 0
        ? `No open ${modeWord} positions`
        : `Supervising ${openCount} open ${modeWord} position${openCount === 1 ? '' : 's'}`;
  const pendingPart =
    pendingCount === undefined
      ? 'approvals unavailable'
      : pendingCount === 0
        ? '0 waiting for approval'
        : `${pendingCount} waiting for approval`;
  return isDemo
    ? `${openPart} · ${pendingPart} (read-only demo)`
    : `${openPart} · ${pendingPart}`;
}

const styles = StyleSheet.create({
  cover: {
    overflow: 'hidden',
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 158,
    paddingHorizontal: 20,
    paddingVertical: 18,
    justifyContent: 'center',
  },
  sun: { position: 'absolute', right: '9%', bottom: 42 },
  ridges: { position: 'absolute', width: '62%', right: 0, bottom: 0, height: 102 },
  content: { gap: 6, maxWidth: '88%' },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  eyebrow: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 1.2,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 9999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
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
    fontSize: 38,
    lineHeight: 42,
    letterSpacing: -1.3,
    paddingTop: 2,
  },
  summary: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 2,
  },
});
