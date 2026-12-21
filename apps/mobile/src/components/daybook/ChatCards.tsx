import { StyleSheet, Text, View } from 'react-native';
import {
  ArrowUpRight,
  ChartCandlestick,
  Layers,
  Radar,
  Shield,
  Telescope,
  TrendingDown,
} from 'lucide-react-native';
import { MotionReveal } from '../MotionReveal';
import { CompanyLogo } from './CompanyLogo';
import { DecisionPaper, paperTones } from './DecisionPaper';
import { PressScale } from './MotionPrimitives';
import { type, useInk, useIsDark } from './style';

const ideas = [
  {
    title: 'Today’s trades',
    caption: 'Find a setup',
    icon: Radar,
    tone: 'blue',
    prompt: 'Find good trades to take today.',
  },
  {
    title: 'Long term',
    caption: 'Three stocks and why',
    icon: Telescope,
    tone: 'lavender',
    prompt: 'Which 3 stocks would you recommend for the long term and why?',
  },
  {
    title: 'Tesla',
    caption: 'Analyze TSLA',
    icon: ChartCandlestick,
    prompt: 'Give me an analysis of Tesla.',
  },
  {
    title: 'Bearish stocks',
    caption: 'Look for shorts',
    icon: TrendingDown,
    prompt: 'Which stocks are bearish today? Suggest a short position.',
  },
  {
    title: 'Options',
    caption: '$100 · 5% drawdown',
    icon: Layers,
    prompt: 'Find an options trade with $100 and 5% drawdown.',
  },
  {
    title: 'Buying puts',
    caption: 'Explore a contract',
    icon: Shield,
    prompt: 'Suggest a put to buy.',
  },
] as const;

type Select = { onChoose: (prompt: string) => void };

export function ChatIdeas({ onChoose }: Select) {
  const ink = useInk();
  const paper = paperTones[useIsDark() ? 'dark' : 'light'];
  return (
    <View style={styles.grid}>
      {ideas.map((idea, i) => {
        const tone = 'tone' in idea ? idea.tone : undefined;
        const colors = tone && paper[tone];
        const Icon = idea.icon;
        return (
          <View key={idea.title} style={styles.cell}>
            <MotionReveal delay={Math.floor(i / 2) * 45} vertical={6}>
              <PressScale
                accessibilityRole="button"
                accessibilityLabel={idea.prompt}
                accessibilityHint="Fills the message for you to edit and send"
                onPress={() => onChoose(idea.prompt)}
                haptic="selection"
                style={[
                  styles.card,
                  { borderColor: colors?.border ?? ink.hairline, backgroundColor: ink.bgTile },
                ]}
              >
                {tone && <DecisionPaper tone={tone} />}
                <View style={type.row}>
                  <Icon size={22} color={colors?.ink ?? ink.accentText} strokeWidth={1.7} />
                  <ArrowUpRight size={16} color={colors?.muted ?? ink.textSecondary} />
                </View>
                <View style={styles.labels}>
                  <Text
                    style={[type.body, styles.strong, { color: colors?.ink ?? ink.textPrimary }]}
                  >
                    {idea.title}
                  </Text>
                  <Text style={[type.label, { color: colors?.muted ?? ink.textSecondary }]}>
                    {idea.caption}
                  </Text>
                </View>
              </PressScale>
            </MotionReveal>
          </View>
        );
      })}
    </View>
  );
}

export type Insight = { symbol: string; title: string; detail: string; prompt?: string };

export function ChatInsight({
  card,
  onChoose,
  disabled,
}: Select & { card: Insight; disabled: boolean }) {
  const ink = useInk();
  const { symbol, title, detail, prompt } = card;
  return (
    <View
      style={[
        styles.card,
        styles.insight,
        { borderColor: ink.hairline, backgroundColor: ink.bgTile },
      ]}
    >
      <View style={type.row}>
        <CompanyLogo symbol={symbol} size={38} />
        <View style={styles.flex}>
          <Text style={[type.label, { color: ink.textSecondary }]}>{symbol}</Text>
          <Text style={[type.body, styles.strong, { color: ink.textPrimary }]}>{title}</Text>
        </View>
      </View>
      <Text selectable style={[type.body, { color: ink.textSecondary }]}>
        {detail}
      </Text>
      {prompt && !disabled && (
        <PressScale
          accessibilityRole="button"
          accessibilityHint="Fills a follow-up message"
          style={[type.button, { backgroundColor: ink.bgTileInset }]}
          onPress={() => onChoose(prompt)}
        >
          <Text style={[type.label, styles.shrink, { color: ink.accentText }]}>
            {/^(approve|decline|close)\b/i.test(prompt) ? 'Preview · ' : ''}
            {prompt}
          </Text>
          <ArrowUpRight size={16} color={ink.accentText} />
        </PressScale>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  cell: { flexGrow: 1, flexBasis: '46%', minWidth: 128 },
  card: { borderRadius: 22, borderWidth: 1, padding: 14, overflow: 'hidden', gap: 14 },
  insight: { alignSelf: 'stretch', gap: 12 },
  strong: { fontWeight: '600' },
  labels: { gap: 2 },
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
});
