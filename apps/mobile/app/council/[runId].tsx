import { goBack } from '@/lib/navigation';
import { decisionText, strategyLabel } from '@/lib/decisionText';
import {CouncilMeter} from '@/components/daybook/AgentProgress';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { Paper } from '@/components/daybook/Paper';
import { MotionReveal } from '@/components/MotionReveal';
//
// Watches a background council run live: Router → analysts → Selector →
// Drafter → Risk Officer, each row flipping pending → running → done
// (or skipped) as the polled progress feed advances. The risk verdict
// row is the finale: approved links to the pick detail (platinum CTA —
// never green, per DESIGN.md), vetoed shows the named rule.

import { useMemo } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import type { AgentRunResponse, CouncilNode, CouncilProgressEvent } from '@app/shared-types';
import { cn } from '@app/ui';

import { BentoCTA, HeroHeadline, HeroSub, Tile } from '@/components/bento';
import { useCouncilProgress } from '@/hooks/useCouncilRun';
import { runErrorMessage } from '@/lib/api';
import { PressScale } from '@app/ui/press';

const NODE_ORDER: CouncilNode[] = [
  'selector',
  'router',
  'technical',
  'fundamental',
  'macro',
  'drafter',
  'risk_officer',
];

const NODE_LABEL: Record<CouncilNode, string> = {
  router: 'Router',
  technical: 'Technical analyst',
  fundamental: 'Fundamental analyst',
  macro: 'Macro analyst',
  selector: 'Strategy selector',
  drafter: 'Drafter',
  risk_officer: 'Risk officer',
};

type RowState = 'pending' | 'running' | 'done' | 'skipped';

interface NodeRow {
  node: CouncilNode;
  state: RowState;
  summary: Record<string, unknown> | null;
}

function buildRows(events: CouncilProgressEvent[]): NodeRow[] {
  const byNode = new Map<
    CouncilNode,
    { status: string; summary: Record<string, unknown> | null }
  >();
  for (const e of events) {
    byNode.set(e.node, { status: e.status, summary: e.summary });
  }
  return NODE_ORDER.map((node) => {
    const seen = byNode.get(node);
    if (!seen) return { node, state: 'pending' as const, summary: null };
    if (seen.status === 'skipped') return { node, state: 'skipped' as const, summary: null };
    if (seen.status === 'completed') return { node, state: 'done' as const, summary: seen.summary };
    return { node, state: 'running' as const, summary: null };
  });
}

export default function CouncilTheaterScreen() {
  const { runId, symbol } = useLocalSearchParams<{ runId: string; symbol?: string }>();
  const router = useRouter();
  const { data, isError, error, refetch } = useCouncilProgress(runId ?? null);

  const rows = useMemo(() => buildRows(data?.events ?? []), [data?.events]);
  const running = data == null || data.status === 'running';
  const result = data?.result ?? null;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView contentContainerClassName="px-5 pb-16 pt-4 gap-4">
        <PressScale
          onPress={() => goBack(router)}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          className="min-h-[44px] justify-center"
        >
          <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
            ← Back
          </Text>
        </PressScale>

        <Tile className="gap-2 overflow-hidden">
          <Paper />
          <View className="flex-row items-center gap-3">
            {symbol && <CompanyLogo symbol={symbol} size={42} />}
            <HeroHeadline>{symbol ?? 'Council'}</HeroHeadline>
          </View>
          <HeroSub>
            {running
              ? 'The council is deliberating…'
              : data?.status === 'failed'
                ? 'Run failed'
                : 'Deliberation complete'}
          </HeroSub>
          <CouncilMeter data={data}/>
        </Tile>

        {isError || data?.status === 'failed' ? (
          <Tile className="gap-1.5">
            <Text className="font-sans text-[14px] font-medium text-rose dark:text-rose-dark">
              {
                // A "failed" run completed server-side (e.g. the LLM call
                // itself errored mid-pass) and carries its own real reason —
                // show that verbatim rather than a generic transport
                // message. `isError` (this progress poll never got a good
                // response) is the transport case; `runErrorMessage` gives
                // it the same honest, non-blaming copy every other call
                // site now shares instead of a screen-specific string.
                data?.status === 'failed'
                  ? (data.error ?? 'The council run failed unexpectedly.')
                  : runErrorMessage(error)
              }
            </Text>
            <Text className="font-sans text-[13px] text-text-tertiary dark:text-text-tertiary-dark">
              The run may have expired - head back and run again.
            </Text>
            <BentoCTA
              label="Try again"
              onPress={() => void refetch()}
              accessibilityLabel="Retry loading this council run"
            />
          </Tile>
        ) : (
          rows.map((row) => (
            <MotionReveal key={row.node + row.state}>
              <NodeRowTile row={row} />
            </MotionReveal>
          ))
        )}

        {result != null && (
          <VerdictTile result={result} onOpenPick={(id) => router.replace(`/pick/${id}`)} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function NodeRowTile({ row }: { row: NodeRow }) {
  const dimmed = row.state === 'skipped';
  return (
    <Tile
      className={cn('flex-row items-start gap-3', dimmed && 'opacity-70')}
      accessibilityLabel={`${NODE_LABEL[row.node]}: ${row.state}`}
    >
      <View className="w-6 items-center pt-0.5">
        {row.state === 'running' ? (
          <ActivityIndicator size="small" />
        ) : (
          <Text
            className={cn(
              'text-[15px] font-medium',
              row.state === 'done' && 'text-mint dark:text-mint-dark',
              row.state === 'pending' && 'text-text-tertiary dark:text-text-tertiary-dark',
              row.state === 'skipped' && 'text-text-tertiary dark:text-text-tertiary-dark',
            )}
          >
            {row.state === 'done' ? '✓' : row.state === 'skipped' ? '–' : '·'}
          </Text>
        )}
      </View>
      <View className="flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-baseline justify-between">
          <Text className="font-sans text-[14px] font-medium text-text-primary dark:text-text-primary-dark">
            {NODE_LABEL[row.node]}
          </Text>
          <ScoreBadge summary={row.summary} node={row.node} />
        </View>
        {row.node === 'router' && Array.isArray(row.summary?.analystSubset) &&
          row.summary.analystSubset.length > 0 && (
            <Text className="font-sans text-[13px] text-text-secondary dark:text-text-secondary-dark">
              Selected · {row.summary.analystSubset.map((role) => strategyLabel(String(role))).join(' · ')}
            </Text>
          )}
        {row.state === 'skipped' && (
          <Text className="font-sans text-[13px] text-text-secondary dark:text-text-secondary-dark">
            Skipped · This run did not use the {NODE_LABEL[row.node].toLowerCase()}.
          </Text>
        )}
        {typeof row.summary?.thesis === 'string' ? (
          <Text className="font-sans text-[14px] leading-[19px] text-text-secondary dark:text-text-secondary-dark">
            {decisionText(row.summary.thesis)}
          </Text>
        ) : null}
      </View>
    </Tile>
  );
}

function ScoreBadge({
  summary,
  node,
}: {
  summary: Record<string, unknown> | null;
  node: CouncilNode;
}) {
  if (!summary) return null;
  if (node === 'risk_officer') {
    const approved = summary.approved === true;
    return (
      <Text
        className={cn(
          'text-[14px] font-semibold',
          approved ? 'text-mint dark:text-mint-dark' : 'text-rose dark:text-rose-dark',
        )}
      >
        {approved
          ? 'CLEAR'
          : `VETO · ${typeof summary.vetoRule === 'string' ? strategyLabel(summary.vetoRule) : 'rule fired'}`}
      </Text>
    );
  }
  if (typeof summary.score === 'number') {
    return (
      <Text
        className="font-sans text-[14px] font-medium text-text-primary dark:text-text-primary-dark"
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {Math.round(summary.score)}
      </Text>
    );
  }
  if (typeof summary.regime === 'string') {
    return (
      <Text className="font-sans text-[13px] font-semibold text-text-secondary dark:text-text-secondary-dark">
        {strategyLabel(summary.regime)}
      </Text>
    );
  }
  if (typeof summary.strategy === 'string') {
    return (
      <Text
        className="font-sans text-[13px] text-text-secondary dark:text-text-secondary-dark"
        numberOfLines={1}
      >
        {strategyLabel(summary.strategy)}
      </Text>
    );
  }
  return null;
}

function VerdictTile({
  result,
  onOpenPick,
}: {
  result: AgentRunResponse;
  onOpenPick: (id: string) => void;
}) {
  if (result.proposal != null) {
    const p = result.proposal;
    return (
      <Tile className="gap-2 bg-mint-subtle dark:bg-mint-subtle-dark">
        <Text className="font-sans text-[12px] font-semibold text-mint dark:text-mint-dark">
          Proposal ready
        </Text>
        <Text className="font-sans text-[14px] font-medium text-text-primary dark:text-text-primary-dark">
          {p.side} {p.qty} {p.symbol} · ~$
          {Math.round(p.estimatedNotional).toLocaleString('en-US')}
        </Text>
        <BentoCTA
          label="Review & approve"
          onPress={() => onOpenPick(p.id)}
          accessibilityLabel={`Review the ${p.symbol} proposal`}
        />
      </Tile>
    );
  }
  return (
    <Tile className="gap-1.5">
      <Text className="font-sans text-[12px] font-semibold text-text-secondary dark:text-text-secondary-dark">
        {result.finalAction === 'VETOED' ? 'Vetoed by the risk engine' : 'Council holds'}
      </Text>
      <Text className="font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark">
        {decisionText(result.riskReason) || 'No trade this run.'}
        {result.riskVetoRule ? ` (${strategyLabel(result.riskVetoRule)})` : ''}
      </Text>
    </Tile>
  );
}
