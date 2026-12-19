import { useId } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { paperTones } from '@app/ui/tokens';

import { useAccount } from '@/hooks/useAccount';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useOpenPositions } from '@/hooks/usePositions';
import { useIsDemoSession } from '@/lib/demoSession';

import { GrossResult } from './GrossResult';
import { useInk, useIsDark, useReveal } from './style';

/**
 * Editorial Journal masthead inspired by Daybook Light Page 01.
 *
 * Luminous sunlit horizon gradient with twin layered waves and rising sun,
 * communicating broker/mode status, 24h realized P&L, and a calm 1-line
 * supervision summary. All colors derive strictly from `palette` & `paperTones`.
 */
export function JournalCover() {
  const dark = useIsDark();
  const ink = useInk();
  const mode = dark ? 'dark' : 'light';
  const warm = paperTones[mode].gold;
  const sky = paperTones[mode].blue;
  const isDemo = useIsDemoSession();
  const id = 'sky' + useId().replace(/[^a-z0-9]/gi, '');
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

  const pillBg = isLive
    ? ink.roseSubtle
    : connected
      ? ink.mintSubtle
      : warm.badgeBg;
  const pillBorder = isLive ? ink.rose : connected ? ink.mint : warm.border;
  const pillDot = isLive ? ink.rose : connected ? ink.mint : ink.textTertiary;
  const pillText = isLive ? ink.rose : connected ? ink.mint : warm.muted;

  return (
    <View
      style={[
        styles.cover,
        {
          backgroundColor: ink.bgTile,
          borderColor: dark ? warm.border : ink.hairline,
        },
      ]}
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" viewBox="0 0 400 180" preserveAspectRatio="none" aria-hidden>
          <Defs>
            <LinearGradient id={id + 'wash'} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={ink.bgTile} stopOpacity={1} />
              <Stop offset="56%" stopColor={warm.start} stopOpacity={dark ? 0.65 : 0.92} />
              <Stop offset="100%" stopColor={warm.mid} stopOpacity={dark ? 0.5 : 0.72} />
            </LinearGradient>
            <RadialGradient id={id + 'halo'} cx="84%" cy="32%" r="46%">
              <Stop offset="0%" stopColor={warm.end} stopOpacity={dark ? 0.28 : 0.36} />
              <Stop offset="100%" stopColor={warm.start} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width="400" height="180" fill={`url(#${id}wash)`} />
          <Rect width="400" height="180" fill={`url(#${id}halo)`} />
        </Svg>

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
          <Svg width={82} height={82} aria-hidden>
            <Circle
              cx={41}
              cy={41}
              r={39}
              stroke={warm.end}
              strokeOpacity={dark ? 0.35 : 0.4}
              strokeWidth={1}
              fill="none"
            />
            <Circle
              cx={41}
              cy={41}
              r={28}
              fill={warm.end}
              fillOpacity={dark ? 0.38 : 0.34}
            />
          </Svg>
        </Animated.View>

        <View style={styles.waves}>
          <Svg
            width="100%"
            height="100%"
            viewBox="0 0 420 100"
            preserveAspectRatio="none"
            aria-hidden
          >
            <Path
              d="M0 98 C72 62 146 88 228 52 C300 22 362 46 420 16 L420 100 L0 100 Z"
              fill={sky.mid}
              fillOpacity={dark ? 0.26 : 0.36}
            />
            <Path
              d="M40 100 C118 68 188 86 274 58 C338 38 384 52 420 34 L420 100 Z"
              fill={warm.waveA}
              fillOpacity={dark ? 0.6 : 0.85}
            />
            <Path
              d="M0 100 C92 78 168 92 252 68 C322 48 372 62 420 44"
              fill="none"
              stroke={warm.waveLine}
              strokeWidth={1.4}
              opacity={dark ? 0.5 : 0.85}
            />
          </Svg>
        </View>
      </View>

      <View style={styles.content}>
        <View style={styles.eyebrowRow}>
          <Text style={[styles.eyebrow, { color: warm.muted }]}>MORROW</Text>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: pillBg,
                borderColor: pillBorder,
              },
            ]}
          >
            <View style={[styles.statusDot, { backgroundColor: pillDot }]} />
            <Text style={[styles.statusText, { color: pillText }]}>{statusLabel}</Text>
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
  return isDemo
    ? `${openPart} · ${pendingPart} (read-only demo)`
    : `${openPart} · ${pendingPart}`;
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
  sun: { position: 'absolute', right: '7%', top: 18 },
  waves: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 84 },
  content: { gap: 7, maxWidth: '88%' },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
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
