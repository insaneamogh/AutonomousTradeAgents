import { decisionText, fitReasons, isBlocked, strategyLabel } from '@/lib/decisionText';
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { useDecisions } from '@/hooks/useDecisions';
import { MotionReveal } from '@/components/MotionReveal';
import { RiskExplanation } from '@/components/daybook/DecisionMotion';
import { useDecisionTimeline } from '@/hooks/useDecisionTimeline';
import { useApprovalWindow } from '@/hooks/useApprovalWindow';
import { riskVerdict } from '@/lib/decisionMotion';
import { Paper } from '@/components/daybook/Paper';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, RefreshControl, ScrollView, TextInput, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import type { ActivityEntryDto, ApprovalProposalDto, DecisionSummaryDto } from '@app/shared-types';
import { EmptyState, ErrorState, Skeleton, cn, formatRelative } from '@app/ui';

import {
  BentoCTA,
  BentoQuiet,
  DirectionPill,
  HeroHeadline,
  HeroSub,
  Tile,
  TileLabel,
  levelLabel,
} from '@/components/bento';
import { CircuitBreakerBanner } from '@/components/CircuitBreakerBanner';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useActivity } from '@/hooks/useActivity';
import { useStartCouncilRun } from '@/hooks/useCouncilRun';
import { useWatchlist } from '@/hooks/useWatchlist';
import { runErrorMessage } from '@/lib/api';

import { SymbolTypeahead } from '@/components/SymbolTypeahead';

const filters = ['Filled', 'All', 'Buy', 'Sell', 'Pending', 'Held', 'Blocked', 'Activity'] as const;
type Filter = (typeof filters)[number];

export default function LedgerScreen() {
  const router = useRouter();
  const approvals = usePendingApprovals();
  const activity = useActivity(30);
  const startRun = useStartCouncilRun();
  const watchlist = useWatchlist();
  const [blockedId, setBlockedId] = useState<string | null>(null);
  const openBlocked = (id: string) => {
    Keyboard.dismiss();
    setBlockedId(id);
  };
  const [filter, setFilter] = useState<Filter>('Filled');

  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const history = useDecisions({
    q: q || undefined,
    action: filter === 'Filled' ? 'FILLED' : filter === 'Buy' ? 'BUY' : filter === 'Sell' ? 'SELL' : filter === 'Held' ? 'HOLD' : filter === 'Blocked' ? 'VETOED' : undefined,
    offset,
    limit: 15,
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      setOffset(0);
      setQ(query.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  const pending = (approvals.data ?? []).filter((p) =>
    [p.symbol, p.rationale, decisionText(p.rationale), p.side, p.occSymbol].some((x) =>
      x?.toLowerCase().includes(q.toLowerCase()),
    ),
  );
  const events = (activity.data ?? []).filter(
    (e) =>
      [e.headline, decisionText(e.headline), e.symbol, e.kind].some((x) => x.toLowerCase().includes(q.toLowerCase())),
  );
  const showHistory = filter !== 'Pending' && filter !== 'Activity';
  const showPending = filter === 'Pending' || ((filter === 'All' || filter === 'Filled') && !offset);
  const page = (next: number) => {
    setOffset(next);
    scroll.current?.scrollTo({ y: 0 });
  };
  const handleRunCouncil = (nextSymbol: string) => {
    if (startRun.isPending) return;
    startRun.mutate(
      { symbol: nextSymbol, horizon: 'short' },
      {
        // Theater: jump straight into the live council view.
        onSuccess: (res) =>
          router.push({ pathname: `/council/${res.runId}`, params: { symbol: res.symbol } }),
      },
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-bg-canvas dark:bg-bg-canvas-dark">
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerClassName="px-5 pb-20 pt-5 gap-4"
        refreshControl={
          <RefreshControl
            refreshing={history.isRefetching || approvals.isRefetching || activity.isRefetching}
            onRefresh={() => {
              void history.refetch();
              void approvals.refetch();
              void activity.refetch();
            }}
          />
        }
      >
        <CircuitBreakerBanner />
        <View className="flex-row items-center justify-between gap-2">
          <HeroHeadline>Ledger</HeroHeadline>
          <BentoQuiet label="Ghost P&L" onPress={() => router.push('/vetoes')} />
        </View>
        <TextInput
          value={query}
          onChangeText={setQuery}
          accessibilityLabel="Search ledger"
          maxLength={120}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          clearButtonMode="while-editing"
          placeholder={
            showHistory ? 'Search symbols, strategies or reasons' : 'Search symbols or reasons'
          }
          placeholderTextColor="#818898"
          className="min-h-[50px] rounded-full bg-bg-tile-inset px-5 font-sans text-[16px] text-text-primary dark:bg-bg-tile-dark dark:text-text-primary-dark"
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2"
        >
          {filters.map((f) => (
            <FilterChip
              key={f}
              label={
                f === 'Pending' && approvals.data?.length ? f + ' · ' + approvals.data.length : f
              }
              active={filter === f}
              onPress={() => {
                setOffset(0);
                setFilter(f);
              }}
            />
          ))}
        </ScrollView>
        {showPending &&
          (approvals.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : approvals.isError ? (
            <ErrorState
              title="Couldn’t load pending trades"
              description="Try again to see approvals."
              onRetry={() => approvals.refetch()}
            />
          ) : pending.length ? (
            <>
              <TileLabel>Needs your approval</TileLabel>
              {pending.map((p) => (
                <PendingTile key={p.id} p={p} onPress={() => router.push(`/pick/${p.id}`)} />
              ))}
            </>
          ) : filter === 'Pending' ? (
            <EmptyState
              title="No pending trades"
              description={
                q ? 'Try a different search.' : 'Trades that need your approval will appear here.'
              }
            />
          ) : null)}
        {showHistory ? (
          history.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : history.isError ? (
            <ErrorState
              title="Couldn’t load decisions"
              description="Check your connection."
              onRetry={() => history.refetch()}
            />
          ) : history.data?.decisions.length ? (
            <>
              <TileLabel>{history.data.total.toLocaleString()} {filter === 'Filled' ? 'filled decisions' : 'decisions'}</TileLabel>
              <MotionReveal key={filter + offset + q}>
                <Tile className="py-1">
                  {history.data.decisions.map((d, index) => (
                    <DecisionRow
                      key={d.id}
                      d={d}
                      first={index === 0}
                      onPress={() => isBlocked(d) ? openBlocked(d.id) : router.push(`/decision/${d.id}`)}
                    />
                  ))}
                </Tile>
              </MotionReveal>
              <View className="flex-row justify-between">
                {offset > 0 && (
                  <BentoQuiet label="Newer" onPress={() => page(Math.max(0, offset - 15))} />
                )}
                {offset + 15 < history.data.total && (
                  <BentoQuiet label="Older decisions" onPress={() => page(offset + 15)} />
                )}
              </View>
            </>
          ) : (
            <>
              <EmptyState
                title="No matching decisions"
                description={
                  q ? 'Clear your search to see more.' : filter === 'Filled' ? 'No fills yet. Choose All to see proposals, holds and risk checks.' : 'Every council run leaves a record here.'
                }
              />
              {offset > 0 && <BentoQuiet label="Back to latest" onPress={() => page(0)} />}
            </>
          )
        ) : (
          filter !== 'Pending' &&
          (activity.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : activity.isError ? (
            <ErrorState
              title="Couldn’t load activity"
              description="Check your connection."
              onRetry={() => activity.refetch()}
            />
          ) : (
            <>
              <HeroSub>Last 30 events</HeroSub>
              {!events.length && (
                <EmptyState title="No matching activity" description="Try another filter." />
              )}
              {events.map((e) =>
                e.kind === 'vetoed' ? (
                  <VetoTile key={e.id} e={e} onPress={() => openBlocked(e.id.replace(/^act-/, ''))} />
                ) : (
                  <DecidedTile key={e.id} e={e} />
                ),
              )}
            </>
          ))
        )}
        <Tile inset className="gap-2">
          <TileLabel>Run council</TileLabel>
          <HeroSub>Choose a ticker to start a new analysis.</HeroSub>
          <SymbolTypeahead
            onCommitSymbol={handleRunCouncil}
            action="Run"
            isPending={startRun.isPending}
          />
          {(watchlist.data ?? []).length > 0 ? (
            <View className="flex-row flex-wrap gap-2" accessibilityLabel="Watchlist">
              {(watchlist.data ?? []).map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => handleRunCouncil(item.symbol)}
                  disabled={startRun.isPending}
                  accessibilityRole="button"
                  accessibilityLabel={`Run the council on ${item.symbol}`}
                  className="min-h-[44px] justify-center rounded-full border border-hairline px-4 dark:border-hairline-dark"
                >
                  <Text
                    className="font-sans text-[14px] font-medium text-text-primary dark:text-text-primary-dark"
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {item.symbol}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {startRun.isError && (
            <Text className="font-sans text-[14px] text-rose dark:text-rose-dark">
              {runErrorMessage(startRun.error)}
            </Text>
          )}
        </Tile>
      </ScrollView>
      {blockedId && (
        <BlockedDecisionSheet
          id={blockedId}
          onClose={() => setBlockedId(null)}
          onTrace={() => {
            setBlockedId(null);
            router.push(`/decision/${blockedId}`);
          }}
        />
      )}
    </SafeAreaView>
  );
}

function FilterChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Filter: ${label}`}
      accessibilityState={{ selected: active }}
      className={cn(
        // 44pt minimum tap target (CLAUDE.md / HIG).
        'min-h-[44px] items-center justify-center rounded-full px-4 py-2',
        active ? 'bg-cta dark:bg-cta-dark' : 'border border-hairline dark:border-hairline-dark',
      )}
    >
      <Text
        className={cn(
          'text-[14px] font-medium',
          active
            ? 'text-cta-label dark:text-cta-label-dark'
            : 'text-text-secondary dark:text-text-secondary-dark',
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function PendingTile({ p, onPress }: { p: ApprovalProposalDto; onPress: () => void }) {
  const isBuy = p.side === 'BUY';
  const window = useApprovalWindow(p.expiresAt);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open ${p.symbol} pick detail`}
    >
      <Tile className="overflow-hidden gap-2 active:opacity-80">
        <Paper tone="gold" />
        <View className="flex-row flex-wrap items-center gap-2">
          <CompanyLogo symbol={p.symbol} size={36} />
          <Text
            className="font-sans text-[16px] font-medium text-text-primary dark:text-text-primary-dark"
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {p.symbol}
          </Text>
          <DirectionPill
            label={`${p.isOption ? p.side + ' ' + (p.contractType ?? 'option').toUpperCase() : p.opensShort ? 'SHORT' : p.side} · ${levelLabel(p.convictionLevel)}`}
            tone={isBuy ? 'mint' : 'rose'}
          />
        </View>
        <Text
          className="font-sans text-[14px] leading-[19px] text-text-secondary dark:text-text-secondary-dark"
          numberOfLines={2}
        >
          {decisionText(p.rationale)}
        </Text>
        <Text className="font-sans text-[13px] text-text-tertiary dark:text-text-tertiary-dark">
          {p.qty} {p.isOption ? 'contracts' : 'shares'} · ~$
          {Math.round(p.estimatedNotional).toLocaleString('en-US')} · {formatRelative(p.proposedAt)}
          {window.label && (window.closed ? ' · Window closed' : ` · ${window.label} left`)}
        </Text>
      </Tile>
    </Pressable>
  );
}

function BlockedDecisionSheet({ id, onClose, onTrace }: { id: string; onClose: () => void; onTrace: () => void }) {
  const timeline = useDecisionTimeline(id);
  const verdict = timeline.data ? riskVerdict(timeline.data.events) : undefined;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <MotionReveal vertical={24}>
          <SafeAreaView accessibilityViewIsModal edges={['bottom']} className="rounded-t-[28px] bg-bg-tile px-5 pt-4 dark:bg-bg-tile-dark">
            <ScrollView className="max-h-[470px]" contentContainerClassName="gap-3 pb-4">
              <BentoQuiet label="Close risk explanation" onPress={onClose} />
              {timeline.isLoading ? <Skeleton className="h-32 w-full" />
                : timeline.isError ? <ErrorState title="Couldn’t load the risk verdict" onRetry={() => timeline.refetch()} />
                : verdict && timeline.data ? <RiskExplanation symbol={timeline.data.symbol} verdict={verdict} />
                : <HeroSub>Risk explanation unavailable for this decision.</HeroSub>}
              <BentoCTA label="Open decision trace" onPress={onTrace} />
            </ScrollView>
          </SafeAreaView>
        </MotionReveal>
      </View>
    </Modal>
  );
}

function VetoTile({ e, onPress }: { e: ActivityEntryDto; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
    <Tile className="gap-1.5 ">
      <View className="flex-row items-center justify-between">
        <Text
          className="font-sans text-[15px] font-medium text-text-primary dark:text-text-primary-dark"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {e.symbol}
        </Text>
        <View className="rounded-full border border-rose px-2.5 py-1 dark:border-rose-dark">
          <Text className="font-sans text-[12px] font-semibold text-rose dark:text-rose-dark">
            VETOED
          </Text>
        </View>
      </View>
      <Text className="font-sans text-[13px] text-text-secondary dark:text-text-secondary-dark">
        {decisionText(e.headline)} · {formatRelative(e.timestamp)}
      </Text>
    </Tile>
    </Pressable>
  );
}

function DecidedTile({ e }: { e: ActivityEntryDto }) {
  const tone = e.kind === 'filled' ? 'mint' : e.kind === 'approved' ? 'mint' : ('muted' as const);
  return (
    <Tile inset className="gap-1">
      <View className="flex-row items-center justify-between">
        <Text
          className="font-sans text-[14px] font-medium text-text-primary dark:text-text-primary-dark"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {e.symbol}
        </Text>
        <DirectionPill label={e.kind.toUpperCase()} tone={tone} />
      </View>
      <Text className="font-sans text-[13px] text-text-tertiary dark:text-text-tertiary-dark">
        {decisionText(e.headline)} · {formatRelative(e.timestamp)}
      </Text>
    </Tile>
  );
}

function DecisionRow({
  d,
  first,
  onPress,
}: {
  d: DecisionSummaryDto;
  first: boolean;
  onPress: () => void;
}) {
  const outcome = d.fillQty ? d.finalAction + ' · ' + d.fillQty + ' filled' : isBlocked(d) ? 'Blocked' : d.finalAction === 'HOLD' ? 'Held' : d.finalAction + ' · ' + (strategyLabel(d.userResponse) || 'Proposed');
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className={cn(
        'gap-2 py-4 active:opacity-70',
        !first && 'border-t border-hairline dark:border-hairline-dark',
      )}
    >
      <View className="flex-row flex-wrap items-center gap-3">
        <CompanyLogo symbol={d.symbol} size={40} />
        <View className="flex-1">
          <Text className="font-mono text-[17px] text-text-primary dark:text-text-primary-dark">
            {d.symbol}
          </Text>
          <Text className="font-sans text-[14px] text-text-secondary dark:text-text-secondary-dark">
            {formatRelative(d.triggeredAt)} · {d.approvalMode === 'auto' ? 'Auto' : 'Ask'}
          </Text>
        </View>
        <DirectionPill label={outcome} tone={d.fillQty ? 'mint' : isBlocked(d) ? 'rose' : 'muted'} />
      </View>
      <Text
        numberOfLines={2}
        className="font-sans text-[15px] leading-[21px] text-text-secondary dark:text-text-secondary-dark"
      >
        {[isBlocked(d) ? strategyLabel(d.riskVetoRule) : null, ...(d.selectorRationale ? fitReasons(d.selectorRationale) : [strategyLabel(d.selectedStrategy)])]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    </Pressable>
  );
}
