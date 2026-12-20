import { useRouter } from 'expo-router';
import { ChevronRight, Search } from 'lucide-react-native';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { ActivityEntryDto, ApprovalProposalDto, DecisionSummaryDto } from '@app/shared-types';
import { EmptyState, ErrorState, Skeleton, formatRelative } from '@app/ui';

import { CircuitBreakerBanner } from '@/components/CircuitBreakerBanner';
import { MotionReveal } from '@/components/MotionReveal';
import { SymbolTypeahead } from '@/components/SymbolTypeahead';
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
import { CompanyLogo } from '@/components/daybook/CompanyLogo';
import { RiskExplanation } from '@/components/daybook/DecisionMotion';
import { PressScale } from '@/components/daybook/MotionPrimitives';
import { Paper } from '@/components/daybook/Paper';
import { instrument } from '@/components/daybook/companies';
import { useInk } from '@/components/daybook/style';
import { useActivity } from '@/hooks/useActivity';
import { useApprovalWindow } from '@/hooks/useApprovalWindow';
import { usePendingApprovals } from '@/hooks/useApprovals';
import { useStartCouncilRun } from '@/hooks/useCouncilRun';
import { useDecisionTimeline } from '@/hooks/useDecisionTimeline';
import { useDecisions } from '@/hooks/useDecisions';
import { useWatchlist } from '@/hooks/useWatchlist';
import { runErrorMessage } from '@/lib/api';
import { riskVerdict } from '@/lib/decisionMotion';
import { decisionText, fitReasons, isBlocked, strategyLabel } from '@/lib/decisionText';

const filters = ['Filled', 'All', 'Buy', 'Sell', 'Pending', 'Held', 'Blocked', 'Activity'] as const;
type Filter = (typeof filters)[number];

export default function LedgerScreen() {
  const router = useRouter();
  const ink = useInk();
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
    action:
      filter === 'Filled'
        ? 'FILLED'
        : filter === 'Buy'
          ? 'BUY'
          : filter === 'Sell'
            ? 'SELL'
            : filter === 'Held'
              ? 'HOLD'
              : filter === 'Blocked'
                ? 'VETOED'
                : undefined,
    offset,
    limit: 15,
  });
  useEffect(() => {
    if (query.trim() === q) return;
    const timer = setTimeout(() => {
      setOffset(0);
      setQ(query.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [query, q]);
  const pending = (approvals.data ?? []).filter((p) =>
    [p.symbol, p.rationale, decisionText(p.rationale), p.side, p.occSymbol].some((x) =>
      x?.toLowerCase().includes(q.toLowerCase()),
    ),
  );
  const events = (activity.data ?? []).filter((e) =>
    [e.headline, decisionText(e.headline), e.symbol, e.kind].some((x) =>
      x.toLowerCase().includes(q.toLowerCase()),
    ),
  );
  // A cached empty response can be refetching, and search is debounced.
  const searching = query.trim() !== q;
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
    <SafeAreaView edges={['top']} style={[styles.safe, { backgroundColor: ink.bgCanvas }]}>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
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
        <View style={styles.headerRow}>
          <HeroHeadline>Ledger</HeroHeadline>
          <BentoQuiet label="Ghost P&L" onPress={() => router.push('/vetoes')} />
        </View>

        <View
          style={[
            styles.searchWrap,
            { backgroundColor: ink.bgTile, borderColor: ink.hairline },
          ]}
        >
          <Search size={17} color={ink.textTertiary} strokeWidth={2} />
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
            placeholderTextColor={ink.textTertiary}
            style={[styles.searchInput, { color: ink.textPrimary }]}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filtersRow}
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
          (searching || approvals.isPending || (approvals.isFetching && !pending.length) ? (
            <Skeleton className="h-20 w-full rounded-[22px]" />
          ) : approvals.isError ? (
            <ErrorState
              title="Couldn’t load pending trades"
              description="Try again to see approvals."
              onRetry={() => approvals.refetch()}
            />
          ) : pending.length ? (
            <View style={styles.sectionStack}>
              <Text style={[styles.sectionEyebrow, { color: ink.textTertiary }]}>
                NEEDS YOUR APPROVAL
              </Text>
              {pending.map((p) => (
                <PendingTile key={p.id} p={p} onPress={() => router.push(`/pick/${p.id}`)} />
              ))}
            </View>
          ) : filter === 'Pending' ? (
            <EmptyState
              title="No pending trades"
              description={
                q ? 'Try a different search.' : 'Trades that need your approval will appear here.'
              }
            />
          ) : null)}

        {showHistory ? (
          searching || history.isPending || (history.isFetching && !history.data?.decisions.length) ? (
            <Skeleton className="h-32 w-full rounded-[22px]" />
          ) : history.isError ? (
            <ErrorState
              title="Couldn’t load decisions"
              description="Check your connection."
              onRetry={() => history.refetch()}
            />
          ) : history.data?.decisions.length ? (
            <View style={styles.sectionStack}>
              <Text style={[styles.sectionEyebrow, { color: ink.textTertiary }]}>
                {history.data.total.toLocaleString()}{' '}
                {filter === 'Filled' ? 'FILLED DECISIONS' : 'DECISIONS'}
              </Text>
              <MotionReveal key={filter + offset + q}>
                <View
                  style={[
                    styles.ledgerList,
                    { backgroundColor: ink.bgTile, borderColor: ink.hairline },
                  ]}
                >
                  {history.data.decisions.map((d, index) => (
                    <DecisionRow
                      key={d.id}
                      d={d}
                      first={index === 0}
                      onPress={() =>
                        isBlocked(d) ? openBlocked(d.id) : router.push(`/decision/${d.id}`)
                      }
                    />
                  ))}
                </View>
              </MotionReveal>
              <View style={styles.paginationRow}>
                {offset > 0 ? (
                  <BentoQuiet label="Newer" onPress={() => page(Math.max(0, offset - 15))} />
                ) : (
                  <View />
                )}
                {offset + 15 < history.data.total ? (
                  <BentoQuiet label="Older decisions" onPress={() => page(offset + 15)} />
                ) : null}
              </View>
            </View>
          ) : (
            <View style={styles.sectionStack}>
              <EmptyState
                title="No matching decisions"
                description={
                  q
                    ? 'Clear your search to see more.'
                    : filter === 'Filled'
                      ? 'No fills yet. Choose All to see proposals, holds and risk checks.'
                      : 'Every council run leaves a record here.'
                }
              />
              {offset > 0 ? <BentoQuiet label="Back to latest" onPress={() => page(0)} /> : null}
            </View>
          )
        ) : (
          filter !== 'Pending' &&
          (searching || activity.isPending || (activity.isFetching && !events.length) ? (
            <Skeleton className="h-20 w-full rounded-[22px]" />
          ) : activity.isError ? (
            <ErrorState
              title="Couldn’t load activity"
              description="Check your connection."
              onRetry={() => activity.refetch()}
            />
          ) : (
            <View style={styles.sectionStack}>
              <Text style={[styles.sectionEyebrow, { color: ink.textTertiary }]}>
                LAST 30 EVENTS
              </Text>
              {!events.length ? (
                <EmptyState title="No matching activity" description="Try another filter." />
              ) : (
                <View
                  style={[
                    styles.ledgerList,
                    { backgroundColor: ink.bgTile, borderColor: ink.hairline },
                  ]}
                >
                  {events.map((e, index) =>
                    e.kind === 'vetoed' ? (
                      <VetoTile
                        key={e.id}
                        e={e}
                        first={index === 0}
                        onPress={() => openBlocked(e.id.replace(/^act-/, ''))}
                      />
                    ) : (
                      <DecidedTile key={e.id} e={e} first={index === 0} />
                    ),
                  )}
                </View>
              )}
            </View>
          ))
        )}

        <Tile inset className="gap-3">
          <TileLabel>Run council</TileLabel>
          <HeroSub>Choose a ticker to start a new analysis.</HeroSub>
          <SymbolTypeahead
            onCommitSymbol={handleRunCouncil}
            action="Run"
            isPending={startRun.isPending}
          />
          {(watchlist.data ?? []).length > 0 ? (
            <View style={styles.watchlistWrap} accessibilityLabel="Watchlist">
              {(watchlist.data ?? []).map((item) => (
                <PressScale
                  key={item.id}
                  onPress={() => handleRunCouncil(item.symbol)}
                  disabled={startRun.isPending}
                  haptic="light"
                  accessibilityRole="button"
                  accessibilityLabel={`Run the council on ${item.symbol}`}
                  style={[
                    styles.watchChip,
                    { backgroundColor: ink.bgTile, borderColor: ink.hairline },
                  ]}
                >
                  <Text style={[styles.watchChipText, { color: ink.textPrimary }]}>
                    {item.symbol}
                  </Text>
                </PressScale>
              ))}
            </View>
          ) : null}
          {startRun.isError ? (
            <Text style={[styles.runError, { color: ink.rose }]}>
              {runErrorMessage(startRun.error)}
            </Text>
          ) : null}
        </Tile>
      </ScrollView>

      {blockedId ? (
        <BlockedDecisionSheet
          id={blockedId}
          onClose={() => setBlockedId(null)}
          onTrace={() => {
            setBlockedId(null);
            router.push(`/decision/${blockedId}`);
          }}
        />
      ) : null}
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
  const ink = useInk();
  return (
    <PressScale
      onPress={onPress}
      haptic="selection"
      scaleTo={0.94}
      accessibilityRole="button"
      accessibilityLabel={`Filter: ${label}`}
      accessibilityState={{ selected: active }}
      style={[
        styles.filterChip,
        {
          backgroundColor: active ? ink.cta : ink.bgTile,
          borderColor: active ? ink.cta : ink.hairline,
        },
      ]}
    >
      <Text
        style={[
          styles.filterChipText,
          { color: active ? ink.ctaLabel : ink.textSecondary },
        ]}
      >
        {label}
      </Text>
    </PressScale>
  );
}

function PendingTile({ p, onPress }: { p: ApprovalProposalDto; onPress: () => void }) {
  const ink = useInk();
  const window = useApprovalWindow(p.expiresAt);
  const company = instrument(p.symbol).company;
  const badgeText = `${p.isOption ? p.side + ' ' + (p.contractType ?? 'option').toUpperCase() : p.opensShort ? 'SHORT' : p.side} · ${levelLabel(p.convictionLevel)}`;

  return (
    <PressScale
      onPress={onPress}
      haptic="light"
      scaleTo={0.985}
      accessibilityRole="button"
      accessibilityLabel={`Open ${p.symbol} pick detail`}
      style={[styles.pendingCard, { borderColor: ink.hairline }]}
    >
      <Paper />
      <View style={styles.pendingHeader}>
        <CompanyLogo symbol={p.symbol} size={38} />
        <View style={styles.pendingIdentity}>
          <Text numberOfLines={1} style={[styles.pendingName, { color: ink.textPrimary }]}>
            {company?.name ?? p.symbol}
          </Text>
          <Text numberOfLines={1} style={[styles.pendingTicker, { color: ink.textSecondary }]}>
            {company ? p.symbol : 'Pending approval'}
          </Text>
        </View>
        <View
          style={[
            styles.pendingBadge,
            { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
          ]}
        >
          <Text style={[styles.pendingBadgeText, { color: ink.textPrimary }]}>{badgeText}</Text>
        </View>
      </View>
      <Text style={[styles.pendingCopy, { color: ink.textSecondary }]} numberOfLines={2}>
        {decisionText(p.rationale)}
      </Text>
      <Text style={[styles.pendingMeta, { color: ink.textSecondary }]}>
        {p.qty} {p.isOption ? 'contracts' : 'shares'} · ~$
        {Math.round(p.estimatedNotional).toLocaleString('en-US')} · {formatRelative(p.proposedAt)}
        {window.label ? (window.closed ? ' · Window closed' : ` · ${window.label} left`) : ''}
      </Text>
    </PressScale>
  );
}

function BlockedDecisionSheet({
  id,
  onClose,
  onTrace,
}: {
  id: string;
  onClose: () => void;
  onTrace: () => void;
}) {
  const timeline = useDecisionTimeline(id);
  const verdict = timeline.data ? riskVerdict(timeline.data.events) : undefined;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <MotionReveal vertical={24}>
          <SafeAreaView
            accessibilityViewIsModal
            edges={['bottom']}
            className="rounded-t-[28px] bg-bg-tile px-5 pt-4 dark:bg-bg-tile-dark"
          >
            <ScrollView className="max-h-[470px]" contentContainerClassName="gap-3 pb-4">
              <BentoQuiet label="Close risk explanation" onPress={onClose} />
              {timeline.isLoading ? (
                <Skeleton className="h-32 w-full rounded-[22px]" />
              ) : timeline.isError ? (
                <ErrorState
                  title="Couldn’t load the risk verdict"
                  onRetry={() => timeline.refetch()}
                />
              ) : verdict && timeline.data ? (
                <RiskExplanation symbol={timeline.data.symbol} verdict={verdict} />
              ) : (
                <HeroSub>Risk explanation unavailable for this decision.</HeroSub>
              )}
              <BentoCTA label="Open decision trace" onPress={onTrace} />
            </ScrollView>
          </SafeAreaView>
        </MotionReveal>
      </View>
    </Modal>
  );
}

function VetoTile({
  e,
  first,
  onPress,
}: {
  e: ActivityEntryDto;
  first: boolean;
  onPress: () => void;
}) {
  const ink = useInk();
  return (
    <PressScale
      onPress={onPress}
      haptic="light"
      scaleTo={0.99}
      accessibilityRole="button"
      style={[
        styles.ledgerRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
      ]}
    >
      <CompanyLogo symbol={e.symbol} size={38} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowSymbol, { color: ink.textPrimary }]}>{e.symbol}</Text>
        <Text numberOfLines={1} style={[styles.rowReason, { color: ink.textSecondary }]}>
          {decisionText(e.headline)}
        </Text>
      </View>
      <View style={styles.rowRight}>
        <DirectionPill label="Blocked" tone="rose" />
        <View style={styles.rowMetaLine}>
          <Text style={[styles.rowTime, { color: ink.textTertiary }]}>
            {formatRelative(e.timestamp)}
          </Text>
          <ChevronRight size={14} color={ink.textTertiary} />
        </View>
      </View>
    </PressScale>
  );
}

function DecidedTile({ e, first }: { e: ActivityEntryDto; first: boolean }) {
  const ink = useInk();
  const tone = e.kind === 'filled' ? 'mint' : e.kind === 'approved' ? 'mint' : ('muted' as const);
  return (
    <View
      style={[
        styles.ledgerRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
      ]}
    >
      <CompanyLogo symbol={e.symbol} size={38} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowSymbol, { color: ink.textPrimary }]}>{e.symbol}</Text>
        <Text numberOfLines={1} style={[styles.rowReason, { color: ink.textSecondary }]}>
          {decisionText(e.headline)}
        </Text>
      </View>
      <View style={styles.rowRight}>
        <DirectionPill label={e.kind.toUpperCase()} tone={tone} />
        <Text style={[styles.rowTime, { color: ink.textTertiary }]}>
          {formatRelative(e.timestamp)}
        </Text>
      </View>
    </View>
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
  const ink = useInk();
  const blocked = isBlocked(d);
  const outcome = d.fillQty
    ? `${d.finalAction} · ${d.fillQty}`
    : blocked
      ? 'Blocked'
      : d.finalAction === 'HOLD'
        ? 'Held'
        : d.finalAction + ' · ' + (strategyLabel(d.userResponse) || 'Proposed');
  const reason = [
    blocked ? strategyLabel(d.riskVetoRule) : null,
    ...(d.selectorRationale
      ? fitReasons(d.selectorRationale)
      : [strategyLabel(d.selectedStrategy)]),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <PressScale
      onPress={onPress}
      haptic="light"
      scaleTo={0.99}
      accessibilityRole="button"
      style={[
        styles.ledgerRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
      ]}
    >
      <CompanyLogo symbol={d.symbol} size={40} />
      <View style={styles.rowBody}>
        <View style={styles.rowTitleLine}>
          <Text style={[styles.rowSymbol, { color: ink.textPrimary }]}>{d.symbol}</Text>
          <Text style={[styles.rowMode, { color: ink.textTertiary }]}>
            {d.approvalMode === 'auto' ? 'Auto' : 'Ask'}
          </Text>
        </View>
        {reason ? (
          <Text numberOfLines={2} style={[styles.rowReason, { color: ink.textSecondary }]}>
            {reason}
          </Text>
        ) : null}
      </View>
      <View style={styles.rowRight}>
        <DirectionPill
          label={outcome}
          tone={d.fillQty ? 'mint' : blocked ? 'rose' : 'muted'}
        />
        <View style={styles.rowMetaLine}>
          <Text style={[styles.rowTime, { color: ink.textTertiary }]}>
            {formatRelative(d.triggeredAt)}
          </Text>
          <ChevronRight size={14} color={ink.textTertiary} />
        </View>
      </View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 120,
    gap: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  searchWrap: {
    minHeight: 48,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInput: {
    flex: 1,
    minHeight: 46,
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 20,
  },
  filtersRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipText: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '600',
  },
  sectionStack: { gap: 10 },
  sectionEyebrow: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.9,
  },
  ledgerList: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  ledgerRow: {
    minHeight: 68,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowSymbol: {
    fontFamily: 'Figtree',
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  rowMode: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  rowReason: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  rowRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  rowMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  rowTime: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pendingCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    overflow: 'hidden',
  },
  pendingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  pendingIdentity: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  pendingName: {
    fontFamily: 'Figtree',
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
  },
  pendingTicker: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  pendingBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pendingBadgeText: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pendingCopy: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
  },
  pendingMeta: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  watchlistWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  watchChip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  watchChipText: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  runError: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 20,
  },
});
