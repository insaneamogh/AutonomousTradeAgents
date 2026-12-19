import { ExitNotices } from '@/components/daybook/ExitNotices';
import { Moon, Sun, CalendarDays } from 'lucide-react-native';
import { useThemeStore } from '@/stores/themeStore';
import {
  DecisionDeck,
  AgentDots,
  EquityChart,
  GrossResult,
} from '@/components/daybook';
import { useInk, useIsDark, type } from '@/components/daybook/style';
import { JournalOverview } from '@/components/daybook/JournalOverview';
import { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { Skeleton, StatusPill } from '@app/ui';

import { AutoApprovePill } from '@/components/AutoApprovePill';
import { Columns } from '@/components/Columns';
import { ModeBadges } from '@/components/ModeBadges';
import { useIsWide } from '@/lib/layout';
import { DirectionPill, Tile, TileLabel, TileValue } from '@/components/bento';
import { CircuitBreakerBanner } from '@/components/CircuitBreakerBanner';
import { AutonomyTile } from '@/components/home/AutonomyTile';
import { TradingModeTile } from '@/components/home/TradingModeTile';
import type { ComponentHealth, ComponentStatus } from '@/hooks/useHealthFull';
import { useHealthFull } from '@/hooks/useHealthFull';
import { useReviewAgreement } from '@/hooks/useReview';
import type { ScanSignalDto } from '@/hooks/useScannerStatus';
import { useScannerStatus } from '@/hooks/useScannerStatus';

export default function HomeScreen() {
  const router = useRouter();
  const ink = useInk();
  const scroll = useRef<ScrollView>(null);
  const checksOffset = useRef(0);
  const setTheme = useThemeStore((s) => s.setPreference);
  const dark = useIsDark();
  const Icon = dark ? Sun : Moon;
  const wide = useIsWide();
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView ref={scroll} contentContainerClassName="px-5 pb-32 pt-2 gap-5">
        <View style={type.row}>
          <CalendarDays size={17} color={ink.textSecondary} />
          <Text style={[type.label, styles.date, { color: ink.textSecondary }]}>
            {new Date().toLocaleDateString(undefined, {
              weekday: 'long',
              month: 'short',
              day: 'numeric',
            })}
          </Text>
          <AutoApprovePill compact />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Toggle appearance"
            style={[type.button, styles.themeButton, { backgroundColor: ink.bgTileInset }]}
            onPress={() => setTheme(dark ? 'light' : 'dark')}
          >
            <Icon size={19} color={ink.textPrimary} />
          </Pressable>
        </View>
        {wide ? null : <ModeBadges />}
        <CircuitBreakerBanner onReviewPositions={() => router.push('/positions')} />
        <View style={styles.heading}>
          <Text style={[type.title, styles.title, { color: ink.textPrimary }]}>
            Journal
          </Text>
          <GrossResult />
        </View>
        <ExitNotices />
        <Columns
          gap={20}
          primary={
            <>
              <JournalOverview
                wide={wide}
                onApprovals={() => router.push('/approvals')}
                onPortfolio={() => router.push('/positions')}
                onAgents={() => router.push('/strategies')}
                onLedger={() => router.push('/approvals')}
                onDecision={(id) => router.push(`/decision/${id}`)}
                onStatus={() => {
                  if (!wide) scroll.current?.scrollTo({ y: checksOffset.current, animated: false });
                }}
              />
              <Text accessibilityRole="header" style={[type.title, { color: ink.textPrimary }]}>Latest decisions</Text>
              <DecisionDeck
                onPick={(id) => router.push(`/pick/${id}`)}
                onDecision={(id) => router.push(`/decision/${id}`)}
                onLedger={() => router.push('/approvals')}
              />
              <AgentDots onPress={() => router.push('/approvals')} />
              <Pressable accessibilityRole="button" onPress={() => router.push('/vetoes')}>
                <Text style={[type.body, { color: ink.accentPrimary }]}>
                  Blocked trades &amp; ghost P&amp;L ↗
                </Text>
              </Pressable>
            </>
          }
          evidence={
            <>
              <View style={[type.row, styles.portfolio, { borderColor: ink.hairline }]}>
                <Text style={[type.title, { color: ink.textPrimary }]}>Portfolio</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push('/positions')}
                  style={type.button}
                >
                  <Text style={[type.label, { color: ink.accentPrimary }]}>All holdings ↗</Text>
                </Pressable>
              </View>
              <EquityChart />
              <AutonomyTile />
              <View className="flex-row gap-3">
                <TradingModeTile />
              </View>
              <AgreementTile />
              <View onLayout={(event) => { checksOffset.current = event.nativeEvent.layout.y; }}>
                <HealthTile />
              </View>
              <ScannerTile />
            </>
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Calibration tile (30d agreement). Hides until there's data.
// ─────────────────────────────────────────────────────────────────────

function AgreementTile() {
  const router = useRouter();
  const { data, isLoading } = useReviewAgreement(30);
  if (isLoading || !data || data.totalReviewed === 0) return null;

  const pct = Math.round(data.agreementPct);
  const tone: 'mint' | 'rose' | 'default' = pct >= 65 ? 'mint' : pct >= 45 ? 'default' : 'rose';

  return (
    <Pressable
      onPress={() => router.push('/calibration')}
      accessibilityRole="button"
      accessibilityLabel="Open the calibration scorecard"
      className="active:opacity-80"
    >
      <Tile className="flex-row items-center justify-between">
        <View className="flex-1 gap-0.5 pr-3">
          <TileLabel>Review agreement · 30d</TileLabel>
          <Text className="text-[12px] leading-[17px] text-text-secondary dark:text-text-secondary-dark">
            Compared with strategy feedback across {data.totalReviewed} review
            {data.totalReviewed === 1 ? '' : 's'}.
          </Text>
        </View>
        <TileValue size="lg" tone={tone}>
          {pct}%
        </TileValue>
      </Tile>
    </Pressable>
  );
}

// ─────────────────────────────────────────────────────────────────────
// System health tile. Self-hides when unreachable.
// ─────────────────────────────────────────────────────────────────────

function HealthTile() {
  const { data, isLoading, isError } = useHealthFull();
  if (isLoading || isError || !data) {
    return (
      <Tile inset className="gap-2">
        <TileLabel>System checks</TileLabel>
        <Text className="text-[13px] text-text-secondary dark:text-text-secondary-dark">
          {isLoading ? 'Loading checks…' : 'System checks unavailable'}
        </Text>
      </Tile>
    );
  }

  return (
    <Tile inset className="gap-3">
      <TileLabel>System checks</TileLabel>
      <View className="flex-row flex-wrap gap-y-3">
        <View className="w-1/2 pr-2">
          <HealthCell label="COUNCIL" h={data.council} />
        </View>
        <View className="w-1/2 pl-2">
          <HealthCell label="APPROVALS" h={data.approvals} />
        </View>
        <View className="w-1/2 pr-2">
          <HealthCell label="BROKER" h={data.broker} />
        </View>
        <View className="w-1/2 pl-2">
          <HealthCell label="RECONCILER" h={data.reconciler} />
        </View>
        <View className="w-full pt-1">
          <HealthCell label="LLM COST" h={data.llmCost} />
        </View>
      </View>
    </Tile>
  );
}

function HealthCell({ label, h }: { label: string; h: ComponentHealth }) {
  return <StatusPill tone={_toneFromStatus(h.status)} label={label} hint={h.label} layout="dot" />;
}

function _toneFromStatus(s: ComponentStatus): 'ok' | 'warning' | 'danger' | 'muted' {
  switch (s) {
    case 'ok':
      return 'ok';
    case 'warning':
      return 'warning';
    case 'danger':
      return 'danger';
    default:
      return 'muted';
  }
}

// ─────────────────────────────────────────────────────────────────────
// Scanner tile — the deterministic trigger loop (engine.scanner).
//
// Unlike the tiles above, this one never self-hides: SCANNER_ENABLED
// defaults to off, and the point of this tile is making that visible,
// not hiding it further. All four states (scheduler off / not armed /
// armed-clean / armed-with-signals) render something.
// ─────────────────────────────────────────────────────────────────────

function ScannerTile() {
  const { data, isLoading } = useScannerStatus();

  return (
    <Tile className="gap-2">
      <TileLabel>Scanner</TileLabel>
      {isLoading || !data ? (
        <View className="gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </View>
      ) : !data.schedulerEnabled ? (
        <Text className="text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
          Off · set COUNCIL_SCHEDULER_ENABLED=1 to arm the scheduler.
        </Text>
      ) : !data.triggerLoopArmed ? (
        <Text className="text-[12px] text-text-tertiary dark:text-text-tertiary-dark">
          {data.scannerEnabledFlag
            ? 'SCANNER_ENABLED=1 but Alpaca data keys are missing — not started.'
            : 'Baseline sweep only · set SCANNER_ENABLED=1 to scan between sweeps.'}
        </Text>
      ) : data.signals.length === 0 ? (
        <Text className="text-[12px] text-text-secondary dark:text-text-secondary-dark">
          Watching {data.watchlistSize} symbol{data.watchlistSize === 1 ? '' : 's'} · no triggers
          right now.
        </Text>
      ) : (
        <View className="gap-1.5">
          {data.signals.slice(0, 4).map((s: ScanSignalDto, i: number) => (
            <View key={`${s.symbol}-${s.rule}-${i}`} className="flex-row items-center gap-2">
              <Text
                className="w-12 text-[13px] font-medium text-text-primary dark:text-text-primary-dark"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {s.symbol}
              </Text>
              <DirectionPill
                label={s.direction === 'bullish' ? 'BULL' : 'BEAR'}
                tone={s.direction === 'bullish' ? 'mint' : 'rose'}
              />
              <Text
                className="flex-1 text-[12px] text-text-secondary dark:text-text-secondary-dark"
                numberOfLines={1}
              >
                {s.rule.replace(/_/g, ' ')}
              </Text>
            </View>
          ))}
          {data.signals.length > 4 && (
            <Text className="text-[11px] text-text-tertiary dark:text-text-tertiary-dark">
              +{data.signals.length - 4} more
            </Text>
          )}
        </View>
      )}
    </Tile>
  );
}

const styles = StyleSheet.create({
  date: { flex: 1 },
  themeButton: { paddingHorizontal: 12 },
  heading: { gap: 7 },
  title: { fontSize: 38, letterSpacing: -1.4 },
  portfolio: { borderTopWidth: 1, paddingTop: 18 },
});
