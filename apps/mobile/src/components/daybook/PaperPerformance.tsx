import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import { request } from '@/lib/api';
import { strategyLabel } from '@/lib/decisionText';
import { signedMoney, money } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { Tile, TileLabel, BentoQuiet } from '@/components/bento';
import { useReveal } from './style';

const title = 'font-sans text-[16px] font-semibold text-text-primary dark:text-text-primary-dark';
const detail =
  'font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark';
const usd = (n: number) => money(n, 'USD', 2);
const pnl = (n: number) => signedMoney(n, 'USD', 2);

export function PaperPerformance() {
  const user = useAuthStore((s) => (s.status === 'authenticated' ? s.user?.userId : null));
  const { data, isError, refetch } = useQuery({
    queryKey: ['paper-performance', user],
    enabled: !!user,
    queryFn: ({ signal }) =>
      request<PerformanceData>('/api/v1/decisions/paper-performance', { signal }),
    staleTime: 30000,
    refetchInterval: 60000,
  });
  return (
    <Tile className="gap-3">
      <TileLabel>Alpaca · Paper performance</TileLabel>
      {data && <Results data={data} />}
      {isError ? (
        <BentoQuiet
          label={data ? 'Showing previous results · Retry' : 'Performance unavailable · Retry'}
          onPress={() => void refetch()}
        />
      ) : (
        !data && <Text className={detail}>Loading paper trades…</Text>
      )}
    </Tile>
  );
}

interface Group {
  label: string;
  trades: number;
  wins: number;
  winRate: number;
  pnl: number;
  expectancy: number;
  drawdown: number;
  avgReturn: number | null;
}
interface Metrics {
  strategies: Group[];
  entries: Group[];
  exits: (Group & { observed: number; giveback: number | null })[];
  comparison: { pairs: number; gemini: Group | null; deterministic: Group | null };
}
interface PerformanceData {
  baseline: {
    startedAt: string;
    initial: number;
    balance: number;
    pnl: number;
    open: number;
    closed: number;
  };
  overlaps: { symbol: string; lots: number }[];
  history: Metrics;
  experiment: Metrics;
}

function Switch({
  labels,
  selected,
  choose,
}: {
  labels: string[];
  selected: number;
  choose: (i: number) => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-1">
      {labels.map((label, i) => (
        <Pressable
          key={label}
          accessibilityRole="tab"
          accessibilityState={{ selected: i === selected }}
          onPress={() => choose(i)}
          className={
            i === selected
              ? 'rounded-full px-3 min-h-[44px] justify-center bg-[#6050BC]'
              : 'rounded-full px-3 min-h-[44px] justify-center bg-bg-tile-inset dark:bg-bg-tile-inset-dark'
          }
        >
          <Text
            className={i === selected ? 'font-sans text-[14px] font-semibold text-white' : detail}
          >
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function Stats({ group: g, label }: { group: Group; label?: string }) {
  return (
    <View className="gap-1">
      <View className="flex-row flex-wrap justify-between gap-1">
        <Text className={title}>{label ?? strategyLabel(g.label)}</Text>
        <Text className={title}>{pnl(g.pnl)}</Text>
      </View>
      <View className="h-1.5 rounded-full overflow-hidden bg-bg-tile-inset dark:bg-bg-tile-inset-dark">
        <View
          className="h-full rounded-full bg-[#8976E5]"
          style={{ width: `${g.winRate * 100}%` }}
        />
      </View>
      <Text className={detail}>
        {g.wins}/{g.trades} wins ({(g.winRate * 100).toFixed(1)}%) · {pnl(g.expectancy)} per trade
      </Text>
      <Text className={detail}>
        {g.avgReturn != null && `Mean return ${(g.avgReturn * 100).toFixed(2)}% · `}Max drawdown{' '}
        {usd(g.drawdown)}
      </Text>
    </View>
  );
}

function Results({ data }: { data: PerformanceData }) {
  const [scope, setScope] = useState(0);
  const [tab, setTab] = useState(0);
  const opacity = useReveal(scope + '-' + tab, 180);
  const b = data.baseline;
  const m = scope === 0 ? data.history : data.experiment;
  const c = m.comparison;
  const groups = [m.strategies, m.entries, m.exits][tab];
  return (
    <>
      <Switch labels={['All history', 'Fresh baseline']} selected={scope} choose={setScope} />
      {scope === 1 && (
        <Tile inset className="gap-1">
          <Text className={detail}>
            Virtual balance · started {new Date(b.startedAt).toLocaleDateString()}
          </Text>
          <Text className="font-serif text-[30px] text-text-primary dark:text-text-primary-dark">
            {usd(b.balance)}
          </Text>
          <Text className={title}>
            {pnl(b.pnl)} realized · {b.closed} closed · {b.open} open
          </Text>
          <Text className={detail}>
            Starts at {usd(b.initial)}. Only new paper entries count, using actual quantities. Open
            gains and losses are excluded. Your broker balance stays separate.
          </Text>
        </Tile>
      )}
      <Switch
        labels={['Strategies', 'Entries', 'Exits', 'Gemini']}
        selected={tab}
        choose={setTab}
      />
      <Animated.View style={{ opacity }} className="gap-4">
        {tab === 3 ? (
          <>
            <Text className={title}>
              {c.pairs} matched {c.pairs === 1 ? 'pair' : 'pairs'}
            </Text>
            <Text className={detail}>
              Each Gemini check is compared with a rules-only trade in the same strategy, direction
              and market regime within 30 days. Differences don’t prove model impact.
            </Text>
            {c.gemini && c.deterministic ? (
              <>
                <Stats group={c.gemini} label="Gemini reviewed" />
                <Stats group={c.deterministic} label="Rules only" />
              </>
            ) : (
              <Text className={detail}>Waiting for comparable closed trades.</Text>
            )}
          </>
        ) : (
          <>
            {tab === 1 && (
              <Text className={detail}>
                One trade can appear under several signals. Compare each signal separately.
              </Text>
            )}
            {tab === 2 && (
              <Text className={detail}>
                Giveback estimates the drop from positive peak profit to realized P&amp;L.
                Periodic samples can miss price moves.
              </Text>
            )}
            {!groups?.length && (
              <Text className={detail}>No eligible closed trades in this view yet.</Text>
            )}
            {groups?.map((g, i) => {
              const exit = tab === 2 ? m.exits[i] : undefined;
              return (
                <View key={g.label} className="gap-1">
                  <Stats group={g} />
                  {exit && (
                    <Text className={detail}>
                      {exit.giveback == null
                        ? 'No positive peak observed'
                        : `${usd(exit.giveback)} total giveback across ${exit.observed} observed trades`}
                    </Text>
                  )}
                </View>
              );
            })}
            {groups?.length ? (
              <Text className={detail}>
                Closed trades only. The bar shows win rate. Drawdown measures the largest decline in
                cumulative realized P&amp;L.
              </Text>
            ) : null}
          </>
        )}
      </Animated.View>
      <View className="pt-3 border-t border-hairline dark:border-hairline-dark gap-1">
        <Text className={title}>Current account · Overlapping positions</Text>
        <Text className={detail}>
          {data.overlaps.length
            ? data.overlaps.map((x) => x.symbol + ' × ' + x.lots + ' lots').join(' · ')
            : 'No repeated symbols among open paper trades.'}
        </Text>
      </View>
    </>
  );
}
