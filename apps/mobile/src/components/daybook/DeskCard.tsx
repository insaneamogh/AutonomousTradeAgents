/**
 * What the autonomous desk last saw, bought, sold and passed on, in its own
 * words. A pick is a choice, not a fill: sizing and risk checks come after it.
 */
import { ChevronDown } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { PressScale, useReduced } from '@app/ui/press';

import { type DeskPick, useDesk } from '@/hooks/useDesk';
import { CompanyLogo } from './CompanyLogo';
import { collapseOut, expandIn, layoutShift } from './MotionPrimitives';
import { useInk } from './style';

const MARKET = {
  rising: 'Rising market',
  choppy: 'Choppy market',
  falling: 'Falling market',
} as const;
const FORMS = { shares: 'Shares', call: 'Call option', put: 'Put option' } as const;

const OUTCOMES = {
  placed: 'Placed',
  waiting: 'Waiting to be placed',
  blocked: 'Not placed',
  expired: 'Not placed in time',
} as const;

const outcomeText = (pick: DeskPick) =>
  pick.outcome
    ? [OUTCOMES[pick.outcome], pick.outcomeReason].filter(Boolean).join(': ')
    : null;

/** "20m" → "20 minutes", "180m" → "3 hours", "60d" → "about 3 months". */
export function holdText(hold: string): string {
  const n = parseInt(hold, 10);
  if (!Number.isFinite(n)) return hold;
  const say = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (hold.endsWith('m')) return n < 60 ? say(n, 'minute') : say(Math.round(n / 60), 'hour');
  if (n < 21) return say(n, 'trading day');
  if (n < 252) return `about ${say(Math.round(n / 21), 'month')}`;
  return `about ${say(Math.round(n / 252), 'year')}`;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export function DeskCard() {
  const ink = useInk();
  const reduced = useReduced();
  const { data, isLoading, isError, refetch } = useDesk();
  const [showPassed, setShowPassed] = useState(false);

  const run = data?.latest;
  const status = isLoading
    ? 'Loading the desk…'
    : isError || !data
      ? 'Desk status unavailable. Tap to retry.'
      : !data.enabled
        ? 'Off. It needs automatic trades allowed on a paper account.'
        : data.nextAt
          ? `Next look ${when(data.nextAt)}, then every ${data.everyMinutes} minutes`
          : 'On';
  const counts = run?.scanned
    ? `${run.scanned} stocks scanned · ${run.found ?? 0} setups · ${run.offered ?? 0} shown to the agent`
    : null;

  return (
    <Animated.View
      layout={reduced === false ? layoutShift : undefined}
      style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
    >
      <PressScale
        accessibilityRole={isError ? 'button' : undefined}
        disabled={!isError}
        onPress={() => void refetch()}
      >
        <View style={styles.top}>
          <Text accessibilityRole="header" style={[styles.title, { color: ink.textPrimary }]}>
            The desk
          </Text>
          {data?.enabled && run?.market ? (
            <Text style={[styles.pill, { color: ink.accentText, backgroundColor: ink.mintSubtle }]}>
              {MARKET[run.market.state]}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.small, { color: ink.textSecondary }]}>{status}</Text>
      </PressScale>

      {data && !run ? (
        <Text style={[styles.body, { color: ink.textPrimary }]}>
          No run yet. Its picks and its reasons will show here.
        </Text>
      ) : null}

      {run ? (
        <>
          <Text style={[styles.body, { color: ink.textPrimary }]}>
            {run.problem ?? run.market_view ?? 'Nothing stood out.'}
          </Text>
          {run.cashFund ? (
            <Text style={[styles.small, { color: ink.textSecondary }]}>
              {`Idle cash: ${run.cashFund.side === 'BUY' ? 'bought' : 'sold'} ${run.cashFund.qty} SPY`}
            </Text>
          ) : null}
          {run.picks.map((pick, i) => (
            <Animated.View
              key={pick.symbol}
              entering={reduced === false ? FadeInDown.delay(i * 45).duration(220) : undefined}
            >
              <Pick pick={pick} />
            </Animated.View>
          ))}
          {run.exits.map((exit) => (
            <View key={exit.symbol} style={[styles.row, { borderTopColor: ink.hairline }]}>
              <CompanyLogo symbol={exit.symbol} size={34} />
              <View style={styles.flex}>
                <Text
                  style={[styles.label, { color: ink.textPrimary }]}
                >{`Closing ${exit.symbol}`}</Text>
                <Text style={[styles.small, { color: ink.textSecondary }]}>{exit.reason}</Text>
              </View>
            </View>
          ))}
          {!run.picks.length && !run.exits.length && !run.problem ? (
            <Text style={[styles.small, { color: ink.textSecondary }]}>
              No trade chosen in the last look.
            </Text>
          ) : null}
          {run.noShortRoom?.length ? (
            <Text style={[styles.small, { color: ink.textSecondary }]}>
              {`Left out, the limit on short sales is used up: ${run.noShortRoom.join(', ')}`}
            </Text>
          ) : null}
          {run.cannotShort?.length ? (
            <Text style={[styles.small, { color: ink.textSecondary }]}>
              {`Left out, the broker does not allow a short sale: ${run.cannotShort.join(', ')}`}
            </Text>
          ) : null}
          {run.passed.length ? (
            <PressScale
              accessibilityRole="button"
              accessibilityState={{ expanded: showPassed }}
              onPress={() => setShowPassed((v) => !v)}
              style={[styles.passed, { borderTopColor: ink.hairline }]}
            >
              <Text style={[styles.label, styles.flex, { color: ink.textPrimary }]}>
                {`Passed on ${run.passed.length}`}
              </Text>
              <ChevronDown
                size={16}
                color={ink.textTertiary}
                style={showPassed ? styles.flipped : undefined}
              />
            </PressScale>
          ) : null}
          {showPassed ? (
            <Animated.View
              entering={reduced === false ? expandIn : undefined}
              exiting={reduced === false ? collapseOut : undefined}
              style={styles.passedList}
            >
              {run.passed.map((p) => (
                <Text key={p.symbol} style={[styles.small, { color: ink.textSecondary }]}>
                  <Text style={{ color: ink.textPrimary }}>{p.symbol}</Text>
                  {`  ${p.reason}`}
                </Text>
              ))}
            </Animated.View>
          ) : null}
          <Text style={[styles.small, { color: ink.textTertiary }]}>
            {[when(run.at), counts].filter(Boolean).join(' · ')}
          </Text>
        </>
      ) : null}
    </Animated.View>
  );
}

function Pick({ pick }: { pick: DeskPick }) {
  const ink = useInk();
  const form = pick.direction === 'short' ? 'Short sale' : FORMS[pick.form];
  return (
    <View
      accessible
      accessibilityLabel={`${pick.symbol}, ${form}, hold ${holdText(pick.hold)}, conviction ${pick.conviction} of 5. ${outcomeText(pick) ?? ''} ${pick.reason}`}
      style={[styles.row, { borderTopColor: ink.hairline }]}
    >
      <CompanyLogo symbol={pick.symbol} size={34} />
      <View style={styles.flex}>
        <View style={styles.top}>
          <Text style={[styles.label, { color: ink.textPrimary }]}>{pick.symbol}</Text>
          <View style={styles.dots}>
            {[1, 2, 3, 4, 5].map((n) => (
              <View
                key={n}
                style={[
                  styles.dot,
                  { backgroundColor: n <= pick.conviction ? ink.accentPrimary : ink.hairline },
                ]}
              />
            ))}
          </View>
        </View>
        <Text style={[styles.small, { color: ink.accentText }]}>
          {`${form} · hold ${holdText(pick.hold)}`}
        </Text>
        {pick.outcome ? (
          <Text style={[styles.small, { color: ink.textPrimary }]}>{outcomeText(pick)}</Text>
        ) : null}
        <Text style={[styles.small, { color: ink.textSecondary }]}>{pick.reason}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 16, gap: 12 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontFamily: 'Newsreader', fontSize: 24, paddingTop: 2 },
  pill: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    overflow: 'hidden',
  },
  body: { fontFamily: 'Figtree', fontSize: 15, lineHeight: 21 },
  small: { fontFamily: 'Figtree', fontSize: 13, lineHeight: 18 },
  label: { fontFamily: 'Figtree', fontSize: 15, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1, minWidth: 0 },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  passed: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  passedList: { gap: 8 },
  flipped: { transform: [{ rotate: '180deg' }] },
});
