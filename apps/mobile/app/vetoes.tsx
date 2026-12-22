import { goBack } from '@/lib/navigation';
import { decisionText } from '@/lib/decisionText';
import { MotionReveal } from '@/components/MotionReveal';
import { Paper } from '@/components/daybook/Paper';
import { Columns } from '@/components/Columns';
import { ContractFunnel, ScanFunnel } from '@/components/daybook/Funnels';
import { GhostBuckets, TrimList } from '@/components/daybook/GhostBuckets';
import { useFunnel } from '@/hooks/useFunnel';
import { useScanFunnel } from '@/hooks/useScanFunnel';
import { useState } from 'react';
import { ScrollView, Text, View, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { vetoRuleLabels, type VetoRuleDto } from '@app/shared-types';
import { ErrorState, EmptyState, Skeleton, cn } from '@app/ui';

import { BentoQuiet, HeroHeadline, HeroSub, Tile, TileLabel, TileValue } from '@/components/bento';
import { ApiError } from '@/lib/api';
import { humanize, money, signedMoney, wouldHave } from '@/lib/format';
import { useVetoLedger, useVetoExemplar } from '@/hooks/useInsights';
import type { InsightsCurrency, InsightsMarket } from '@/hooks/useInsights';
import { PressScale } from '@app/ui/press';

const MARKETS: { market: InsightsMarket; currency: InsightsCurrency; label: string }[] = [
  { market: 'US', currency: 'USD', label: 'USD' },
  { market: 'IN', currency: 'INR', label: 'INR' },
];

/** `$1,204` / `₹1,20,450` in the ledger's own currency. Never mix the two. */
function fmt(value: number, currency: InsightsCurrency): string {
  return Math.round(value).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  });
}

export default function VetoLedgerScreen() {
  const router = useRouter();
  const [market, setMarket] = useState<InsightsMarket>('US');
  const { data, isLoading, isError, refetch } = useVetoLedger(30, market);
  const currency: InsightsCurrency =
    data?.currency ?? MARKETS.find((m) => m.market === market)?.currency ?? 'USD';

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

        <View>
          <HeroHeadline>Ghost P&L</HeroHeadline>
          <HeroSub>What the risk engine blocked in the last {data?.windowDays ?? 30} days</HeroSub>
        </View>

        <View
          className="flex-row gap-2"
          accessibilityRole="tablist"
          accessibilityLabel="Ledger currency"
          testID="veto-market-control"
        >
          {MARKETS.map((m) => {
            const selected = m.market === market;
            return (
              <PressScale
                containerStyle={styles.fill}
                key={m.market}
                onPress={() => setMarket(m.market)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={`${m.label} ledger`}
                testID={`veto-market-${m.market}`}
                className={cn(
                  'min-h-[44px] items-center justify-center rounded-full border',
                  selected
                    ? 'border-text-primary bg-text-primary dark:border-text-primary-dark dark:bg-text-primary-dark'
                    : 'border-hairline dark:border-hairline-dark',
                )}
              >
                <Text
                  className={cn(
                    'text-[14px] font-medium',
                    selected
                      ? 'text-bg-base dark:text-bg-base-dark'
                      : 'text-text-secondary dark:text-text-secondary-dark',
                  )}
                >
                  {m.label}
                </Text>
              </PressScale>
            );
          })}
        </View>

        <Columns
          primary={
            <>
              {isLoading ? (
                <>
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </>
              ) : isError ? (
                <ErrorState title="Couldn’t load blocked trades" onRetry={() => refetch()} />
              ) : !data || data.totalVetoes === 0 ? (
                <Tile>
                  <EmptyState
                    title="No vetoes in this window"
                    description="When a named risk rule blocks a proposal, it shows up here with what it prevented."
                  />
                </Tile>
              ) : (
                <>
                  <GhostSummary key={market} currency={currency} rules={data.rules} />
                  <View className="flex-row gap-3">
                    <Tile className="flex-1 gap-1">
                      <TileLabel>Blocked</TileLabel>
                      <TileValue>{data.totalVetoes}</TileValue>
                    </Tile>
                    <Tile className="flex-1 gap-1">
                      <TileLabel>Notional stopped</TileLabel>
                      <TileValue>{fmt(data.totalBlockedNotional, currency)}</TileValue>
                    </Tile>
                  </View>
                  {data.rules.map((r) => (
                    <RuleTile key={market + r.rule} r={r} currency={currency} market={market} />
                  ))}
                  <Text className="mt-1 text-center text-[12px] leading-[16px] text-text-tertiary dark:text-text-tertiary-dark">
                    Final amounts include only trades that reached the end of their tracking period.
                  </Text>
                </>
              )}
            </>
          }
          evidence={
            <>
              <GhostBuckets key={market} market={market} currency={currency} />
              {data ? <TrimList ledger={data} /> : null}
              {market === 'US' ? <Funnels /> : null}
            </>
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

/** Both funnels, each with its own retry: they read different endpoints on different cadences. */
function Funnels() {
  const scan = useScanFunnel();
  const contracts = useFunnel(30);
  return (
    <>
      {scan.isError ? (
        <ErrorState title="Couldn’t load the symbol scan funnel" onRetry={() => scan.refetch()} />
      ) : (
        <ScanFunnel
          universe={
            scan.data?.universe ?? { eligibleCount: null, examinedCount: null, refreshedAt: null }
          }
          sweep={scan.data?.sweep ?? null}
          loading={scan.isLoading}
        />
      )}
      {contracts.isError ? (
        <ErrorState title="Couldn’t load the contract funnel" onRetry={() => contracts.refetch()} />
      ) : (
        <ContractFunnel
          stages={contracts.data?.aggregate.stages ?? []}
          loading={contracts.isLoading}
          windowDays={30}
          runs={contracts.data?.aggregate.runs}
          bought={contracts.data?.aggregate.bought}
          reasons={contracts.data?.aggregate.topRejectionReasons}
        />
      )}
    </>
  );
}

const ruleHelp: Record<string, string> = {
  event_check_failed:
    'The event review could not verify the proposal, so the trade was blocked as a precaution.',
  event_veto: 'The review found a risk in recent news or earnings that could affect this trade.',
  min_council_confidence: 'The proposal did not meet the minimum confidence needed for a trade.',
  max_open_positions: 'Another position would exceed the portfolio limit.',
  single_name_concentration: 'This trade would put too much of the portfolio in one company.',
  short_requires_stop: 'A short position needs a protective stop before it can open.',
  short_gross_exposure_cap:
    'This trade would push the combined value of short positions above the limit.',
};

function RuleTile({
  r,
  currency,
  market,
}: {
  r: VetoRuleDto;
  currency: InsightsCurrency;
  market: InsightsMarket;
}) {
  const [open, setOpen] = useState(false);
  const prevented = r.preventedLossUsd;
  const would = wouldHave(r.ghostPnl, r.markedPnl);
  return (
    <Tile className="gap-2">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="flex-1 text-[14px] font-medium text-text-primary dark:text-text-primary-dark">
          {vetoRuleLabels[r.rule] ?? humanize(r.rule)}
        </Text>
        <Text
          className="font-sans text-[14px] font-medium text-text-primary dark:text-text-primary-dark"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          ×{r.count}
        </Text>
      </View>
      {ruleHelp[r.rule] ? <HeroSub>{ruleHelp[r.rule]}</HeroSub> : null}
      <View className="flex-row gap-2">
        <Tile inset className="flex-1 gap-0.5 p-2.5">
          <TileLabel>Blocked</TileLabel>
          <TileValue>{fmt(r.blockedNotional, currency)}</TileValue>
        </Tile>
        <Tile inset className="flex-1 gap-0.5 p-2.5">
          <TileLabel>Final loss avoided</TileLabel>
          <TileValue tone={prevented != null && prevented > 0 ? 'mint' : 'default'}>
            {prevented == null ? 'Pending' : fmt(prevented, currency)}
          </TileValue>
        </Tile>
      </View>

      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <TileLabel>Net effect</TileLabel>
        <TileValue
          tone={would.label === 'saved' ? 'mint' : would.label === 'missed' ? 'rose' : 'default'}
        >
          {would.value == null
            ? 'pending'
            : `${signedMoney(would.value, currency)} · ${would.label}${would.provisional ? ' so far' : ''}`}
        </TileValue>
      </View>
      {r.markedPnl != null && (
        <HeroSub>
          {r.markedCount != null ? `${r.markedCount} of ${r.count} priced · ` : ''}Hypothetical P&L{' '}
          {fmt(r.markedPnl, currency)} so far
        </HeroSub>
      )}
      <BentoQuiet
        label={open ? 'Hide example' : 'Inspect a blocked trade'}
        onPress={() => setOpen((v) => !v)}
      />
      {open && <Exemplar market={market} currency={currency} aggregate={r} />}
    </Tile>
  );
}

function Exemplar({
  market,
  currency,
  aggregate,
}: {
  market: InsightsMarket;
  currency: InsightsCurrency;
  aggregate: VetoRuleDto;
}) {
  const router = useRouter();
  const { data, isLoading, isError, error, refetch } = useVetoExemplar(
    aggregate.ghostPnl == null ? null : aggregate.rule,
    market,
  );
  if (isLoading) return <Skeleton className="h-12 w-full" />;
  if (
    aggregate.ghostPnl == null ||
    (isError && error instanceof ApiError && error.status === 404)
  ) {
    return (
      <MotionReveal>
        <Tile inset className="gap-2">
          <TileLabel>
            {aggregate.latestSymbol ? `Latest block · ${aggregate.latestSymbol}` : 'Blocked trade'}
          </TileLabel>
          <HeroSub>
            {aggregate.markedPnl == null
              ? 'There is no measured outcome for this rule yet. You can still check why the trade was blocked.'
              : `${signedMoney(aggregate.markedPnl, currency, 2)} across this rule so far. Prices can still change before the tracking period ends.`}
          </HeroSub>
          {aggregate.latestDecisionId ? (
            <BentoQuiet
              label="See decision history"
              onPress={() => router.push(`/decision/${aggregate.latestDecisionId}`)}
            />
          ) : null}
        </Tile>
      </MotionReveal>
    );
  }
  if (isError || !data) return <ErrorState title="Example unavailable" onRetry={() => refetch()} />;
  return (
    <MotionReveal key={data.decisionId}>
      <View className="gap-2">
        <Tile inset className="gap-3 overflow-hidden">
          <Paper />
          <View className="absolute inset-0 bg-[#291f49]/90" pointerEvents="none" />
          <View className="flex-row justify-between gap-2">
            <Text className="font-medium text-white">Hypothetical result</Text>
            <Text className="rounded-full bg-black/20 px-3 py-1 text-[12px] text-white">Final</Text>
          </View>
          <Text className="font-sans text-[30px] font-semibold text-white">
            {signedMoney(data.ghostPnl, currency, 2)}
          </Text>
          <View className="h-2 overflow-hidden rounded-full bg-white/20">
            <MotionReveal bar>
              <View className="h-2 w-full rounded-full bg-[#33c2f3]" />
            </MotionReveal>
          </View>
          <Text className="text-[13px] text-white">
            {data.horizonDays} trading days · {data.symbol}
          </Text>
        </Tile>
        <Tile inset className="gap-2">
          <TileLabel>Effect of blocking</TileLabel>
          <TileValue tone={data.ghostPnl < 0 ? 'mint' : 'default'}>
            {data.ghostPnl < 0
              ? `Loss avoided · ${money(data.preventedLossUsd, currency, 2)}`
              : data.ghostPnl > 0
                ? `Gain missed · ${money(data.ghostPnl, currency, 2)}`
                : 'No hypothetical gain or loss'}
          </TileValue>
          <HeroSub>Separate from realized account P&L.</HeroSub>
          {data.lastPrice != null ? (
            <HeroSub>
              Entry to final mark · {money(data.entryPrice, currency, 2)} →{' '}
              {money(data.lastPrice, currency, 2)}
            </HeroSub>
          ) : null}
          {data.rationale ? <HeroSub>{decisionText(data.rationale)}</HeroSub> : null}
          <BentoQuiet
            label="See decision history"
            onPress={() => router.push(`/decision/${data.decisionId}`)}
          />
        </Tile>
      </View>
    </MotionReveal>
  );
}

function GhostSummary({ currency, rules }: { currency: InsightsCurrency; rules: VetoRuleDto[] }) {
  const marked = rules.filter((r) => r.markedPnl != null && (r.markedCount ?? 1) > 0);
  const complete =
    marked.length > 0 &&
    marked.every((r) => r.lossAvoidedUsd != null && r.upsideBlockedUsd != null);
  const net = marked.reduce((v, r) => v + (r.markedPnl ?? 0), 0);
  const avoided = marked.reduce((v, r) => v + (r.lossAvoidedUsd ?? 0), 0);
  const missed = marked.reduce((v, r) => v + (r.upsideBlockedUsd ?? 0), 0);
  const largest = Math.max(avoided, missed);
  return (
    <Tile className="gap-3 overflow-hidden p-5">
      <Paper />
      <TileLabel>Hypothetical P&L so far</TileLabel>
      <HeroHeadline>{marked.length ? fmt(net, currency) : 'Awaiting prices'}</HeroHeadline>
      {complete &&
        [
          ['Losses avoided', avoided],
          ['Gains missed', missed],
        ].map(([label, value], index) => (
          <View key={label} className="gap-1">
            <View className="flex-row flex-wrap justify-between">
              <TileLabel>{label}</TileLabel>
              <TileValue>{fmt(Number(value), currency)}</TileValue>
            </View>
            <View className="overflow-hidden rounded-full bg-bg-tile dark:bg-bg-tile-dark">
              <MotionReveal bar delay={index * 90}>
                <View
                  style={{ width: `${largest ? (Number(value) / largest) * 100 : 0}%` }}
                  className={cn(
                    'h-2 rounded-full',
                    index
                      ? 'bg-rose dark:bg-rose-dark'
                      : 'bg-accent-primary dark:bg-accent-primary-dark',
                  )}
                />
              </MotionReveal>
            </View>
          </View>
        ))}
      <HeroSub>
        What blocked trades would have earned or lost. Includes provisional prices and excludes
        trades without a price. Kept separate from account P&L.
      </HeroSub>
    </Tile>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
