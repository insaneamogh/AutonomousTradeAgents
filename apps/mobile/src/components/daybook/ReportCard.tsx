/**
 * The account's report card. Letters come from prices, on the server: result
 * against SPY, timing, and how the exit was handled. Nothing here is a model's
 * opinion, and nothing here places an order.
 */
import { useRouter } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { PressScale, useReduced } from '@app/ui/press';

import { type GradedTrade, type Letter, useTradeReport } from '@/hooks/useTradeReport';
import { signedMoney } from '@/lib/format';
import { CompanyLogo } from './CompanyLogo';
import { collapseOut, expandIn, layoutShift } from './MotionPrimitives';
import { useInk } from './style';

const FIRST = 5;
const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`;

function LetterChip({ letter, large = false }: { letter: Letter; large?: boolean }) {
  const ink = useInk();
  const good = letter === 'A' || letter === 'B';
  const bad = letter === 'D' || letter === 'F';
  return (
    <View
      style={[
        large ? styles.letterLarge : styles.letter,
        { backgroundColor: good ? ink.gainSubtle : bad ? ink.roseSubtle : ink.bgTileInset },
      ]}
    >
      <Text
        style={[
          large ? styles.letterTextLarge : styles.letterText,
          { color: good ? ink.gain : bad ? ink.rose : ink.textPrimary },
        ]}
      >
        {letter}
      </Text>
    </View>
  );
}

export function ReportCard() {
  const ink = useInk();
  const reduced = useReduced();
  const { data, isLoading, isError, refetch } = useTradeReport();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState('');

  if (isLoading || isError || !data?.grade) {
    return (
      <PressScale
        accessibilityRole={isError ? 'button' : undefined}
        disabled={!isError}
        onPress={() => void refetch()}
        style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
      >
        <Text accessibilityRole="header" style={[styles.title, { color: ink.textPrimary }]}>
          Report card
        </Text>
        <Text style={[styles.small, { color: ink.textSecondary }]}>
          {isLoading
            ? 'Grading your trades…'
            : isError
              ? 'Grades unavailable. Tap to retry.'
              : 'Your first closed trade gets its grade here.'}
        </Text>
      </PressScale>
    );
  }

  const shown = all ? data.trades : data.trades.slice(0, FIRST);
  return (
    <Animated.View
      layout={reduced === false ? layoutShift : undefined}
      style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}
    >
      <View style={styles.top}>
        <LetterChip letter={data.grade} large />
        <View style={styles.flex}>
          <Text accessibilityRole="header" style={[styles.title, { color: ink.textPrimary }]}>
            Report card
          </Text>
          <Text style={[styles.small, { color: ink.textSecondary }]}>
            {`${data.trades.length} closed trades in 12 months · ${signedMoney(data.pnl, 'USD', 0)}`}
          </Text>
        </View>
      </View>

      <View>
        {data.groups.map((g) => (
          <View
            key={g.name}
            accessible
            accessibilityLabel={`${g.name}: grade ${g.grade}, ${g.wins} of ${g.trades} won, ${signedMoney(g.pnl, 'USD', 0)}`}
            style={[styles.group, { borderTopColor: ink.hairline }]}
          >
            <LetterChip letter={g.grade} />
            <View style={styles.flex}>
              <Text style={[styles.label, { color: ink.textPrimary }]}>{g.name}</Text>
              <Text style={[styles.small, { color: ink.textSecondary }]}>
                {`${g.wins} of ${g.trades} won`}
              </Text>
            </View>
            <Text style={[styles.money, { color: g.pnl >= 0 ? ink.gain : ink.rose }]}>
              {signedMoney(g.pnl, 'USD', 0)}
            </Text>
          </View>
        ))}
      </View>

      <Text style={[styles.section, { color: ink.textTertiary }]}>Trade by trade</Text>
      <View>
        {shown.map((t) => (
          <TradeRow
            key={t.decisionId}
            trade={t}
            expanded={open === t.decisionId}
            onToggle={() => setOpen(open === t.decisionId ? '' : t.decisionId)}
          />
        ))}
      </View>
      {data.trades.length > FIRST ? (
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={all ? 'Show fewer' : `Show all ${data.trades.length}`}
          onPress={() => setAll((v) => !v)}
          style={[styles.more, { backgroundColor: ink.bgTileInset }]}
        >
          <Text style={[styles.label, { color: ink.textPrimary }]}>
            {all ? 'Show fewer' : `Show all ${data.trades.length}`}
          </Text>
        </PressScale>
      ) : null}
    </Animated.View>
  );
}

function TradeRow({
  trade,
  expanded,
  onToggle,
}: {
  trade: GradedTrade;
  expanded: boolean;
  onToggle: () => void;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const router = useRouter();
  const market = trade.spyPct === null ? trade.kind : `SPY ${pct(trade.spyPct)}`;
  return (
    <View style={[styles.trade, { borderTopColor: ink.hairline }]}>
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${trade.symbol}, grade ${trade.grade}, ${signedMoney(trade.pnl, 'USD', 0)}. ${trade.lesson}`}
        onPress={onToggle}
        style={styles.tradeTop}
      >
        <CompanyLogo symbol={trade.symbol} size={36} />
        <View style={styles.flex}>
          <Text style={[styles.label, { color: ink.textPrimary }]}>
            {trade.symbol}
            <Text style={[styles.small, { color: ink.textSecondary }]}>
              {`  ${pct(trade.returnPct)} · ${market}`}
            </Text>
          </Text>
          <Text style={[styles.small, { color: ink.textSecondary }]}>{trade.lesson}</Text>
        </View>
        <LetterChip letter={trade.grade} />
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
          style={styles.parts}
        >
          {trade.parts.map((p) => (
            <View key={p.name} style={styles.part}>
              <Text style={[styles.small, styles.partName, { color: ink.textSecondary }]}>
                {p.name}
              </Text>
              <View style={[styles.track, { backgroundColor: ink.bgTileInset }]}>
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${(100 * p.points) / p.outOf}%`,
                      backgroundColor: ink.accentPrimary,
                    },
                  ]}
                />
              </View>
              <Text style={[styles.small, styles.partPoints, { color: ink.textPrimary }]}>
                {`${p.points}/${p.outOf}`}
              </Text>
            </View>
          ))}
          <PressScale
            accessibilityRole="button"
            onPress={() => router.push(`/decision/${trade.decisionId}`)}
            style={styles.link}
          >
            <Text style={[styles.label, { color: ink.accentText }]}>
              {`${signedMoney(trade.pnl, 'USD', 2)} · See the full decision`}
            </Text>
          </PressScale>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, padding: 18, gap: 14 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  title: { fontFamily: 'Newsreader', fontSize: 24 },
  section: {
    fontFamily: 'Figtree',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  small: { fontFamily: 'Figtree', fontSize: 13, lineHeight: 18 },
  label: { fontFamily: 'Figtree', fontSize: 15, fontWeight: '600' },
  money: {
    fontFamily: 'Figtree',
    fontSize: 17,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  letter: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letterText: { fontFamily: 'Newsreader', fontSize: 20, lineHeight: 26 },
  letterLarge: {
    width: 60,
    height: 60,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letterTextLarge: { fontFamily: 'Newsreader', fontSize: 38, lineHeight: 48 },
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  trade: { borderTopWidth: StyleSheet.hairlineWidth },
  tradeTop: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  parts: { gap: 8, paddingBottom: 8 },
  part: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  partName: { width: 82 },
  partPoints: { width: 44, textAlign: 'right', fontVariant: ['tabular-nums'] },
  track: { flex: 1, height: 7, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 4 },
  link: { minHeight: 44, justifyContent: 'center' },
  more: { minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  flipped: { transform: [{ rotate: '180deg' }] },
});
