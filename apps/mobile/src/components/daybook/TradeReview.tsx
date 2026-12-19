import { StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowUpRight, Check, CheckCircle2, ChevronsRight, X } from 'lucide-react-native';
import { useRef } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Ellipse } from 'react-native-svg';
import type { Grade, ReviewQueueItem } from '@/hooks/useReview';
import { decisionText, fitReasons, strategyLabel } from '@/lib/decisionText';
import { currencyOf, money, signedMoney } from '@/lib/format';
import { Tile, TileLabel } from '@/components/bento';
import { CompanyLogo } from './CompanyLogo';
import { Paper } from './Paper';
import { driver, ease, type, useInk, useReduced, useReveal } from './style';

export function Progress({ graded, total }: { graded: number; total: number }) {
  const ink = useInk();
  const sweep = useReveal(String(graded) + '/' + total, 320, true);
  if (!total) return null;
  const count = Math.min(24, total);
  const pct = Math.round((100 * graded) / total);
  return (
    <View style={styles.progress}>
      <View style={type.row}>
        <Text style={[type.body, { color: ink.textPrimary }]}>
          {graded} of {total} reviewed
        </Text>
        <Text style={[type.label, { color: ink.textSecondary }]}>
          {total - graded} left · {pct}%
        </Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Review progress"
        accessibilityValue={{ min: 0, max: total, now: graded }}
        style={styles.track}
      >
        {Array.from({ length: count }, (_, i) => {
          const fraction = Math.min(1, Math.max(0, (graded * count) / total - i));
          const start = (i / count) * 0.65;
          return (
            <View key={i} style={[styles.segment, { backgroundColor: ink.borderStrong }]}>
              <Animated.View
                style={[
                  styles.fill,
                  {
                    width: `${fraction * 100}%`,
                    backgroundColor: ink.accentPrimary,
                    opacity: sweep.interpolate({
                      inputRange: [start, start + 0.35],
                      outputRange: [0.4, 1],
                      extrapolate: 'clamp',
                    }),
                  },
                ]}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
}

const exits: Record<string, string> = {
  bracket_stop: 'Stop loss filled',
  bracket_target: 'Profit target filled',
  agent_time: 'Holding period ended',
  agent_target: 'Target reached',
  agent_stop: 'Stop loss reached',
  agent_signal: 'Exit signal',
  user_manual: 'Closed manually',
  option_expired: 'Option expired',
  option_trail_stop: 'Trailing stop reached',
  external_close: 'Closed at broker',
};
function stamp(s: string) {
  return new Date(s).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function TradeSummary({
  item,
  disabled,
  submit,
}: {
  item: ReviewQueueItem;
  disabled: boolean;
  submit: (grade: Grade) => void;
}) {
  const ink = useInk();
  const router = useRouter();
  const reduced = useReduced();
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  // Capture only the result panel. The note and the rest of the page scroll normally.
  // An ordinary vertical scroll must never submit a Skip.
  const skip = Gesture.Pan()
    .enabled(!disabled)
    .runOnJS(true)
    .activateAfterLongPress(250)
    .activeOffsetY(-24)
    .onUpdate((e) => {
      if (reduced === false) y.value = Math.min(0, Math.max(-24, e.translationY * 0.18));
    })
    .onEnd((e) => {
      if (e.translationY < -120 && Math.abs(e.translationX) < 55) submit('skip');
    })
    .onFinalize(() => {
      y.value = withTiming(0, { duration: 155 });
    });
  const pan = Gesture.Pan()
    .enabled(!disabled)
    .runOnJS(true)
    .activeOffsetX([-12, 12])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      if (reduced === false) {
        x.value = Math.max(-44, Math.min(44, e.translationX * 0.3));
        y.value = Math.min(0, Math.max(-24, e.translationY * 0.18));
      }
    })
    .onEnd((e) => {
      if (Math.abs(e.translationX) > 100 && Math.abs(e.translationX) > Math.abs(e.translationY))
        submit(e.translationX > 0 ? 'good' : 'bad');
    })
    .onFinalize(() => {
      x.value = withTiming(0, { duration: 155 });
      y.value = withTiming(0, { duration: 155 });
    });
  const move = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }],
  }));
  const pnl = item.realizedPnl;
  const currency = currencyOf(item.symbol);
  const color = pnl == null || pnl === 0 ? ink.textPrimary : pnl < 0 ? ink.rose : ink.mint;
  const signals = fitReasons(item.selectorRationale);
  const fit = Math.max(0, Math.min(100, Math.round(item.selectorConfidence * 100)));
  const reveal = useReveal(item.decisionId, 240);
  const muted = [type.label, { color: ink.textSecondary }];
  return (
    <Tile className="gap-4 p-5">
      <View style={type.row}>
        <View style={styles.identity}>
          <CompanyLogo size={46} symbol={item.symbol} />
          <View style={styles.ticker}>
            <Text selectable style={[type.number, styles.symbol, { color: ink.textPrimary }]}>
              {item.symbol}
            </Text>
            <Text style={muted}>
              {strategyLabel(item.side.toLowerCase())}
              {item.fillQty != null ? ' · ' + item.fillQty.toLocaleString() : ''}
              {item.fillAvgPrice != null ? ' @ ' + money(item.fillAvgPrice, currency, 2) : ''}
            </Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Full decision"
          onPress={() => router.push('/decision/' + item.decisionId)}
          style={({ pressed }) => [
            type.button,
            {
              paddingHorizontal: 12,
              backgroundColor: ink.bgTileInset,
              opacity: pressed ? 0.65 : 1,
            },
          ]}
        >
          <Text style={[type.label, { color: ink.textPrimary }]}>Full decision</Text>
          <ArrowUpRight size={16} color={ink.textPrimary} />
        </Pressable>
      </View>
      <GestureDetector gesture={Gesture.Race(pan, skip)} touchAction="pan-y">
        <Reanimated.View style={[styles.result, move]}>
          <Paper tone={pnl == null || pnl === 0 ? 'lilac' : pnl < 0 ? 'peach' : 'cyan'} />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.art,
              {
                transform: [
                  { translateX: reveal.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) },
                ],
              },
            ]}
          >
            <Svg width={214} height={260} aria-hidden>
              {Array.from({ length: 17 }, (_, i) => (
                <Ellipse
                  key={i}
                  cx={145}
                  cy={118}
                  rx={46 + i * 4}
                  ry={60 + i * 6}
                  rotation={i * 3}
                  origin="145,118"
                  stroke={color}
                  strokeWidth={1}
                  fill="none"
                />
              ))}
            </Svg>
          </Animated.View>
          <TileLabel>Gross realized P&amp;L</TileLabel>
          <Text
            adjustsFontSizeToFit
            numberOfLines={1}
            style={[type.number, styles.amount, { color }]}
          >
            {signedMoney(pnl, currency, 2)}
          </Text>
          {item.closeReason && (
            <Text style={[type.body, { color: ink.textPrimary }]}>
              {exits[item.closeReason] ?? strategyLabel(item.closeReason)}
            </Text>
          )}
        </Reanimated.View>
      </GestureDetector>
      <View style={styles.times}>
        <View style={styles.time}>
          <Text style={muted}>Decision</Text>
          <Text style={[type.body, { color: ink.textPrimary }]}>{stamp(item.triggeredAt)}</Text>
        </View>
        {item.closedAt && (
          <View style={styles.time}>
            <Text style={muted}>Closed</Text>
            <Text style={[type.body, { color: ink.textPrimary }]}>{stamp(item.closedAt)}</Text>
          </View>
        )}
      </View>
      {item.selectedStrategy && (
        <View style={[styles.strategy, { borderColor: ink.hairline }]}>
          <View style={[type.row, styles.wrap]}>
            <Text style={[type.title, styles.heading, { color: ink.textPrimary }]}>
              {strategyLabel(item.selectedStrategy)}
            </Text>
            <Text style={[type.label, { color: ink.accentText }]}>{fit}% strategy fit</Text>
          </View>
          {item.regime && <Text style={muted}>Market · {strategyLabel(item.regime)}</Text>}
          {signals.length > 0 && <Text style={muted}>{signals.join(' · ')}</Text>}
        </View>
      )}
      {(
        [
          ['Bull case', item.bullCase],
          ['Bear case', item.bearCase],
        ] as const
      ).map(([label, body]) =>
        body?.trim() ? (
          <View key={label} style={styles.thesis}>
            <TileLabel>{label}</TileLabel>
            <Text numberOfLines={4} style={muted}>
              {decisionText(body)}
            </Text>
          </View>
        ) : null,
      )}
    </Tile>
  );
}

export function GradeButtons({
  disabled,
  submit,
}: {
  disabled: boolean;
  submit: (grade: Grade) => void;
}) {
  return (
    <View style={styles.controls}>
      {(['bad', 'skip', 'good'] as const).map((g) => (
        <GradeButton key={g} grade={g} disabled={disabled} onPress={() => submit(g)} />
      ))}
    </View>
  );
}

function GradeButton({
  grade,
  disabled,
  onPress,
}: {
  grade: Grade;
  disabled: boolean;
  onPress: () => void;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const scale = useRef(new Animated.Value(1)).current;
  const isGood = grade === 'good';
  const isBad = grade === 'bad';
  const Icon = isGood ? Check : isBad ? X : ChevronsRight;
  const label = isGood ? 'Good call' : isBad ? 'Bad call' : 'Skip';
  const color = isGood ? ink.mint : isBad ? ink.rose : ink.textSecondary;
  const backgroundColor = isGood ? ink.mintSubtle : isBad ? ink.roseSubtle : ink.bgTileInset;
  const borderColor = isGood ? ink.mint : isBad ? ink.rose : ink.borderStrong;

  function press(toValue: number) {
    Animated.timing(scale, {
      toValue,
      duration: reduced === false ? 120 : 0,
      easing: ease,
      useNativeDriver: driver,
    }).start();
  }
  return (
    <Animated.View style={[styles.verdict, { transform: [{ scale }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={grade === 'skip' ? 'Skip this trade' : 'Mark as ' + label.toLowerCase()}
        disabled={disabled}
        onPress={onPress}
        onPressIn={() => press(0.96)}
        onPressOut={() => press(1)}
        style={({ pressed }) => [
          styles.action,
          {
            backgroundColor,
            borderColor,
            opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <View style={styles.iconSlot}>
          <Icon size={18} color={color} strokeWidth={2.2} />
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          style={[styles.label, { color }]}
        >
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function Receipt({ symbol }: { symbol: string }) {
  const ink = useInk();
  const reveal = useReveal(symbol, 180);
  return (
    <Animated.View
      style={[
        styles.receipt,
        {
          transform: [
            { translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [5, 0] }) },
          ],
        },
      ]}
    >
      <CheckCircle2 color={ink.mint} size={17} />
      <Text accessibilityLiveRegion="polite" style={[type.label, { color: ink.mint }]}>
        {symbol} review saved
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  progress: { gap: 10 },
  track: { flexDirection: 'row', gap: 5 },
  segment: { flex: 1, height: 7, borderRadius: 6, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 6 },
  identity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  ticker: { flex: 1 },
  symbol: { fontWeight: '600' },
  result: { padding: 20, gap: 6, borderRadius: 18, overflow: 'hidden' },
  art: { position: 'absolute', right: -68, top: -60, opacity: 0.32 },
  amount: { fontSize: 40, letterSpacing: -1.5 },
  times: { flexDirection: 'row', gap: 14, flexWrap: 'wrap' },
  time: { flexGrow: 1, gap: 4 },
  strategy: { gap: 8, borderTopWidth: 1, paddingTop: 14 },
  wrap: { flexWrap: 'wrap' },
  heading: { fontSize: 23 },
  thesis: { gap: 4 },
  controls: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  verdict: { flex: 1, minWidth: 0 },
  action: {
    minHeight: 72,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  iconSlot: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
    textAlign: 'center',
    width: '100%',
    includeFontPadding: false,
  },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
