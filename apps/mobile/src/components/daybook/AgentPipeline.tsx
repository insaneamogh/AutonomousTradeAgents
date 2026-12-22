/**
 * The desk's path from symbols to fills, from the server's own counts.
 *
 * Two windows, labelled on every stage: the scan funnel covers the latest
 * sweep, decisions cover 30 days. A stage with no recorded count reads
 * "unavailable", never zero.
 */
import { ChevronDown } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { PressScale, useReduced } from '@app/ui/press';
import type { ScanFunnelSweepDto } from '@app/shared-types';

import { useScanFunnel } from '@/hooks/useScanFunnel';
import { useAgentSummary } from './AgentActivity';
import { collapseOut, expandIn, layoutShift } from './MotionPrimitives';
import { useInk } from './style';

export interface Stage {
  key: string;
  label: string;
  /** null when nothing records it. */
  count: number | null;
  window: string;
  detail: string;
}

export function pipelineStages(
  sweep: ScanFunnelSweepDto | null | undefined,
  decisions:
    | { cleared: number; event_passed?: number; submitted?: number; blocked: number; filled: number }
    | undefined,
): Stage[] {
  const latest = 'latest sweep';
  const month = '30 days';
  return [
    {
      key: 'scanned',
      label: 'Scanned',
      count: sweep?.watchlistSize ?? null,
      window: latest,
      detail: sweep
        ? `Symbols examined in the sweep of ${new Date(sweep.generatedAt).toLocaleString()}.`
        : 'No completed sweep has been recorded since the scanner started.',
    },
    {
      key: 'fit',
      label: 'Strategy fit',
      count: sweep?.clearedMath ?? null,
      window: latest,
      detail: sweep
        ? `${sweep.clearedMath} cleared the minimum strategy fit; ${sweep.admittedToLlm} went on to AI review.`
        : 'Needs a completed sweep.',
    },
    {
      key: 'risk',
      label: 'Passed risk',
      count: decisions?.cleared ?? null,
      window: month,
      detail: decisions
        ? `${decisions.cleared} decisions passed the risk checks and ${decisions.blocked} were blocked.`
        : 'Decision history could not be read.',
    },
    {
      key: 'veto',
      label: 'Event veto',
      count: decisions?.event_passed ?? null,
      window: month,
      detail: 'Passed the news and earnings check that runs after risk.',
    },
    {
      key: 'submitted',
      label: 'Submitted',
      count: decisions?.submitted ?? null,
      window: month,
      detail: 'Decisions with an order the broker acknowledged.',
    },
    {
      key: 'filled',
      label: 'Filled',
      count: decisions?.filled ?? null,
      window: month,
      detail: decisions
        ? 'Decisions with at least one broker fill.'
        : 'Decision history could not be read.',
    },
  ];
}

export function AgentPipeline() {
  const ink = useInk();
  const reduced = useReduced();
  const scan = useScanFunnel();
  const summary = useAgentSummary();
  const [open, setOpen] = useState('');
  const loading = scan.isLoading || summary.isLoading;
  const stages = pipelineStages(
    scan.isError ? undefined : scan.data?.sweep,
    summary.isError ? undefined : summary.data,
  );

  return (
    <View style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: ink.textPrimary }]}>
        Pipeline
      </Text>
      {loading ? (
        <Text style={[styles.detail, { color: ink.textSecondary }]}>Loading counts…</Text>
      ) : (
        stages.map((stage, i) => {
          const expanded = open === stage.key;
          const known = stage.count !== null;
          const value = known ? stage.count!.toLocaleString() : 'unavailable';
          return (
            // Flows in once, in reading order: mounting is the only trigger.
            <Animated.View
              key={stage.key}
              entering={reduced === false ? FadeInDown.delay(i * 45).duration(220) : undefined}
              layout={reduced === false ? layoutShift : undefined}
              style={i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline }}
            >
              <PressScale
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={`${stage.label}: ${value}, ${stage.window}`}
                onPress={() => setOpen(expanded ? '' : stage.key)}
                style={styles.row}
              >
                <View
                  style={[
                    styles.node,
                    known
                      ? { backgroundColor: ink.accentPrimary, borderColor: ink.accentPrimary }
                      : { borderColor: ink.borderStrong },
                  ]}
                />
                <View style={styles.flex}>
                  <Text style={[styles.label, { color: ink.textPrimary }]}>{stage.label}</Text>
                  <Text style={[styles.window, { color: ink.textSecondary }]}>{stage.window}</Text>
                </View>
                <Text
                  style={
                    known
                      ? [styles.count, { color: ink.textPrimary }]
                      : [styles.unknown, { color: ink.textTertiary }]
                  }
                >
                  {value}
                </Text>
                <ChevronDown
                  size={16}
                  color={ink.textTertiary}
                  style={expanded ? styles.flipped : undefined}
                />
              </PressScale>
              {expanded ? (
                <Animated.View
                  entering={reduced === false ? expandIn : undefined}
                  exiting={reduced === false ? collapseOut : undefined}
                >
                  <Text style={[styles.detail, styles.inset, { color: ink.textSecondary }]}>
                    {stage.detail}
                  </Text>
                </Animated.View>
              ) : null}
            </Animated.View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 14 },
  title: { fontFamily: 'Newsreader', fontSize: 24, paddingTop: 4, paddingBottom: 6 },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  node: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
  flex: { flex: 1, minWidth: 0 },
  label: { fontFamily: 'Figtree', fontSize: 15, fontWeight: '600' },
  window: { fontFamily: 'Figtree', fontSize: 12 },
  count: { fontFamily: 'Figtree', fontSize: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  unknown: { fontFamily: 'Figtree', fontSize: 13 },
  flipped: { transform: [{ rotate: '180deg' }] },
  detail: { fontFamily: 'Figtree', fontSize: 13, lineHeight: 19 },
  inset: { paddingLeft: 22, paddingBottom: 12 },
});
