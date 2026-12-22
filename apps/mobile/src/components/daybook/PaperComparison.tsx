import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Animated, Text, TextInput, View } from 'react-native';

import { useSymbolSearch } from '@/hooks/useSymbolSearch';
import { useBrokerConnections } from '@/hooks/useBrokerConnections';
import { ApiError, request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

import { type, useInk, useReveal } from './style';
import { PressScale } from '@app/ui/press';

interface Research {
  symbol: string;
  bars: number;
  asOf: string | null;
  comparison?: Comparison;
  strategies?: { strategy: string; meanReturnPct: number | null; windows: number[] }[];
}

interface Portfolio {
  netPct: number;
  trades: number;
  exposurePct: number;
  drawdownPct: number;
  feesPct: number;
  slippagePct: number;
}

interface Group {
  label: string;
  sample: number;
  holds: number;
  limited: boolean;
  reviewDeltaPp: number;
  recordedCostUsd: number | null;
  pricedReviews: number;
}

interface Comparison {
  status: 'ready' | 'no_pairs' | 'benchmark_unavailable';
  portfolios: Record<string, Portfolio>;
  start?: string;
  end?: string;
  pairs: number;
  pending: number;
  overlapping: number;
  unmatched: number;
  minSample: number;
  limited: boolean;
  feeBps: number;
  slippageBps: number;
  byModel: Group[];
  byTrigger: Group[];
  byStrategyRegime: Group[];
  byRiskRule: { label: string; sample: number; lossesAvoided: number; gainsMissed: number }[];
}

const label = (value: string) =>
  value
    .replaceAll('_', ' ')
    .replace(/\bsma\b/gi, 'SMA')
    .replace(/\brsi\b/gi, 'RSI');
const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2);

function Results({ comparison: c }: { comparison: Comparison }) {
  const ink = useInk();
  const [details, toggle] = useState(false);
  const reveal = useReveal(c.end ?? c.status, 220);
  const caption = [type.label, { color: ink.textSecondary }];
  const heading = [type.body, { color: ink.textPrimary }];
  if (c.status === 'benchmark_unavailable') {
    return <Text style={caption}>SPY history is unavailable. Try again later.</Text>;
  }
  return (
    <Animated.View style={[styles.comparison, { opacity: reveal }]}>
      {c.pairs ? (
        <>
          <Text style={caption}>
            {c.start} – {c.end} · {c.pairs} matched windows
          </Text>
          {Object.entries(c.portfolios).map(([name, p]) => (
            <View key={name} style={styles.section}>
              <View style={type.row}>
                <Text style={heading}>{name}</Text>
                <Text style={[type.number, { color: p.netPct < 0 ? ink.rose : ink.textPrimary }]}>
                  {signed(p.netPct)}%
                </Text>
              </View>
              <View
                accessibilityLabel={name + ' exposure'}
                style={[styles.track, { backgroundColor: ink.bgTileInset }]}
              >
                <View
                  style={[
                    styles.fill,
                    { width: `${p.exposurePct}%`, backgroundColor: ink.accentPrimary },
                  ]}
                />
              </View>
              <Text style={caption}>
                {p.exposurePct.toFixed(0)}% invested · {p.drawdownPct.toFixed(2)}% drawdown ·{' '}
                {p.trades} trades
              </Text>
            </View>
          ))}
          <Text style={caption}>
            Each review starts at the next open and ends at the fifth close. Hybrid holds stay in
            cash. SPY stays invested. Includes {c.feeBps} bp fees and {c.slippageBps} bp slippage
            per side. Excludes dividends, financing and model costs.
          </Text>
          {c.limited && (
            <Text style={caption}>
              Early results · fewer than {c.minSample} non-overlapping windows. Avoid ranking
              strategies on this sample.
            </Text>
          )}
        </>
      ) : (
        <Text style={caption}>
          No mature reviews yet. Hybrid needs five completed sessions after a review to compare it
          with Quant and SPY.
        </Text>
      )}
      <Text style={caption}>
        {c.pending} awaiting prices · {c.overlapping} overlapping · {c.unmatched} missing dates
      </Text>
      {(c.pairs > 0 || c.byRiskRule.length > 0) && (
        <PressScale
          accessibilityRole="button"
          accessibilityState={{ expanded: details }}
          onPress={() => toggle(!details)}
          style={[type.button, { backgroundColor: ink.bgTileInset }]}
        >
          <Text style={heading}>{details ? 'Hide attribution' : 'What changed the result?'}</Text>
        </PressScale>
      )}
      {details && (
        <>
          {c.pairs > 0 && (
            <Text style={caption}>
              Average Hybrid return minus Quant in percentage points per window. Groups overlap.
              Observed differences do not establish cause.
            </Text>
          )}
          {(
            [
              ['Model', c.byModel],
              ['Review trigger', c.byTrigger],
              ['Strategy and trend', c.byStrategyRegime],
            ] as const
          ).map(
            ([title, groups]) =>
              groups.length > 0 && (
                <View key={title} style={styles.section}>
                  <Text style={heading}>{title}</Text>
                  {groups.map((g) => (
                    <View key={g.label}>
                      <Text style={caption}>
                        {label(g.label)} · {signed(g.reviewDeltaPp)} pp
                      </Text>
                      <Text style={caption}>
                        {g.holds} holds in {g.sample} reviews{g.limited ? ' · small sample' : ''}
                      </Text>
                      {title === 'Model' && (
                        <Text style={caption}>
                          {g.recordedCostUsd == null
                            ? 'Cost unavailable'
                            : '$' +
                              g.recordedCostUsd.toFixed(4) +
                              ' recorded across ' +
                              g.pricedReviews +
                              ' reviews'}
                        </Text>
                      )}
                    </View>
                  ))}
                </View>
              ),
          )}
          {c.byRiskRule.length > 0 && (
            <>
              <Text style={heading}>Risk vetoes</Text>
              <Text style={caption}>
                Separate five-session estimates for blocked signals. Dates may overlap.
              </Text>
              {c.byRiskRule.map((r) => (
                <Text key={r.label} style={caption}>
                  {label(r.label)} · {r.sample} blocked · {r.lossesAvoided} losses avoided ·{' '}
                  {r.gainsMissed} gains missed
                </Text>
              ))}
            </>
          )}
        </>
      )}
    </Animated.View>
  );
}

export function PaperComparison() {
  const ink = useInk();
  const [draft, setDraft] = useState('');
  const [ticker, setTicker] = useState('');
  const user = useAuthStore((s) => s.user?.userId);
  const connections = useBrokerConnections();
  const account = connections.data?.find(
    (b) => b.broker === 'alpaca' && b.isPaper && b.status === 'active',
  );
  const search = useSymbolSearch(account && !ticker ? draft : '', { limit: 4 });
  const result = useQuery({
    queryKey: ['strategies', 'paperComparison', user, account?.id, ticker],
    queryFn: ({ signal }) =>
      request<Research>(`/api/v1/strategies/research/${encodeURIComponent(ticker)}`, { signal }),
    enabled: Boolean(ticker && user && account),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  const valid = /^[A-Z0-9 .&'-]{1,40}$/.test(draft.trim());
  const submit = () => {
    if (!valid || result.isFetching || !account) return;
    if (ticker === draft.trim()) void result.refetch();
    else setTicker(draft.trim());
  };
  const caption = [type.label, { color: ink.textSecondary }];
  return (
    <View style={styles.panel}>
      <Text style={[type.title, { color: ink.textPrimary }]}>Paper comparison</Text>
      <Text style={caption}>
        Quant, Hybrid and SPY · Reviewed signals before risk checks. Simulated returns only.
      </Text>
      {account ? (
        <>
          <View style={type.row}>
            <TextInput
              accessibilityLabel="US stock ticker"
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="Ticker or company"
              placeholderTextColor={ink.textSecondary}
              value={draft}
              onChangeText={(v) => {
                setTicker('');
                setDraft(v.toUpperCase());
              }}
              onSubmitEditing={submit}
              returnKeyType="go"
              maxLength={40}
              style={[
                type.body,
                styles.field,
                { backgroundColor: ink.bgTileInset, color: ink.textPrimary },
              ]}
            />
            <PressScale
              accessibilityRole="button"
              onPress={submit}
              disabled={!valid || result.isFetching}
              style={[
                type.button,
                valid ? styles.actionEnabled : styles.actionDisabled,
                { backgroundColor: ink.cta },
              ]}
            >
              <Text style={[type.body, { color: ink.ctaLabel }]}>
                {result.isFetching ? 'Loading…' : 'Compare'}
              </Text>
            </PressScale>
          </View>
          {!ticker && draft.trim() && Array.isArray(search.data)
            ? search.data.map((hit) => (
                <PressScale
                  key={hit.symbol}
                  accessibilityRole="button"
                  onPress={() => {
                    setDraft(hit.symbol);
                    setTicker(hit.symbol);
                  }}
                  style={styles.choice}
                >
                  <Text style={[type.body, { color: ink.textPrimary }]}>{hit.symbol}</Text>
                  <Text style={caption}>{hit.name}</Text>
                </PressScale>
              ))
            : null}
          {draft && !valid ? <Text style={caption}>Enter a valid US stock ticker.</Text> : null}
          {ticker && !result.isFetching ? (
            <View accessibilityLiveRegion="polite" style={styles.message}>
              <Text style={[type.body, { color: ink.textPrimary }]}>
                {result.data?.symbol ?? ticker}
              </Text>
              {result.isError || !result.data?.comparison ? (
                <Text style={caption}>
                  {result.error instanceof ApiError && result.error.status === 404
                    ? 'No history for this symbol. Check the ticker or select a company from search.'
                    : result.error instanceof ApiError && result.error.status === 422
                      ? 'Choose a specific ticker from the search results.'
                      : 'Paper comparison unavailable. Verify your Alpaca connection and retry.'}
                </Text>
              ) : (
                <>
                  {result.data.asOf && (
                    <Text style={caption}>
                      {result.data.bars} daily bars through {result.data.asOf}
                    </Text>
                  )}
                  <Results key={ticker} comparison={result.data.comparison} />
                  {!result.data.comparison.pairs &&
                    result.data.strategies?.some((s) => s.meanReturnPct != null) && (
                      <View style={styles.message}>
                        <Text style={[type.body, { color: ink.textPrimary }]}>
                          Historical simulations
                        </Text>
                        <Text style={caption}>
                          Average return per 60-session test window. These are separate from matched
                          reviews and paper fills.
                        </Text>
                        {result.data.strategies.map(
                          (s) =>
                            s.meanReturnPct != null && (
                              <Text key={s.strategy} style={caption}>
                                {label(s.strategy)} · {signed(s.meanReturnPct)}% ·{' '}
                                {s.windows.length} windows
                              </Text>
                            ),
                        )}
                      </View>
                    )}
                </>
              )}
            </View>
          ) : null}
        </>
      ) : (
        <Text style={caption}>
          {connections.isLoading
            ? 'Checking Alpaca…'
            : connections.isError
              ? 'Unable to check broker connections.'
              : 'Connect an Alpaca paper account to compare reviews.'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  choice: { minHeight: 44, justifyContent: 'center' },
  comparison: { gap: 12 },
  section: { gap: 6 },
  track: { height: 5, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 5 },
  panel: { gap: 12, paddingVertical: 12 },
  field: { flex: 1, minHeight: 46, minWidth: 0, paddingHorizontal: 12, borderRadius: 14 },
  actionEnabled: { opacity: 1 },
  actionDisabled: { opacity: 0.55 },
  message: { gap: 8 },
});
