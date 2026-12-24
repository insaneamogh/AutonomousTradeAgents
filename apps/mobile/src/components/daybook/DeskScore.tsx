/**
 * Whether the AI's choices beat simple alternatives: SPY, every setup, and the setups
 * it refused. The server does the arithmetic and writes the verdict.
 */
import { StyleSheet, Text, View } from 'react-native';

import { type DeskScore as Score, useDesk } from '@/hooks/useDesk';
import { useInk } from './style';

const sign = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '');
const pct = (n: number | null) => (n == null ? '–' : `${sign(n)}${Math.abs(n).toFixed(1)}%`);
const usd = (n: number) => `${sign(n)}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });

export function DeskScore() {
  const { data } = useDesk();
  return data?.score ? <Card score={data.score} /> : null;
}

function Card({ score }: { score: Score }) {
  const ink = useInk();
  const groups = [
    ['AI chose', score.taken],
    ['AI refused', score.refused],
    ['Every setup', score.every],
  ] as const;
  const { money } = score;
  const small = [styles.small, { color: ink.textSecondary }];
  const figure = [styles.label, styles.cell, { color: ink.textPrimary }];
  return (
    <View style={[styles.card, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: ink.textPrimary }]}>
        Is the AI helping?
      </Text>
      <Text style={[styles.body, { color: ink.textPrimary }]}>{score.verdict.text}</Text>

      <View>
        <View style={styles.row}>
          <Text style={[small, styles.name]}>Average a trade</Text>
          <Text style={[small, styles.cell]}>Result</Text>
          <Text style={[small, styles.cell]}>Against SPY</Text>
        </View>
        {groups.map(([name, g]) => (
          <View
            key={name}
            accessible
            accessibilityLabel={`${name}: ${plural(g.setups, 'setup')}, ${pct(g.gainPct)} on average, ${pct(g.vsSpyPct)} against SPY`}
            style={[styles.row, styles.line, { borderTopColor: ink.hairline }]}
          >
            <View style={styles.name}>
              <Text style={[styles.label, { color: ink.textPrimary }]}>{name}</Text>
              <Text style={small}>{`${plural(g.setups, 'setup')}, ${g.finished} finished`}</Text>
            </View>
            <Text style={figure}>{pct(g.gainPct)}</Text>
            <Text style={figure}>{pct(g.vsSpyPct)}</Text>
          </View>
        ))}
      </View>

      {money.trades ? (
        <Text style={[styles.body, { color: ink.textPrimary }]}>
          {`On the account: ${plural(money.trades, 'trade')} made ${usd(money.pnl)}. The money used to buy would have made ${usd(money.spyPnl)} in SPY.`}
        </Text>
      ) : null}
      <Text style={[styles.small, { color: ink.textTertiary }]}>
        {`Since ${day(score.since)}, updated ${day(score.at)}. Each setup is followed by the same rules, whether or not it was chosen or could be placed.${
          score.waiting ? ` ${score.waiting} not measured yet.` : ''
        }`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 16, gap: 12 },
  title: { fontFamily: 'Newsreader', fontSize: 24, paddingTop: 2 },
  body: { fontFamily: 'Figtree', fontSize: 15, lineHeight: 21 },
  small: { fontFamily: 'Figtree', fontSize: 13, lineHeight: 18 },
  label: { fontFamily: 'Figtree', fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  line: { borderTopWidth: StyleSheet.hairlineWidth },
  name: { flex: 1, minWidth: 0 },
  cell: { width: 84, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
