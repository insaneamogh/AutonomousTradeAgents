import { useRouter } from 'expo-router';
import { ArrowUpRight, Check, CheckCircle2, ChevronsRight, X } from 'lucide-react-native';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Ellipse } from 'react-native-svg';
import { paperTones } from '@app/ui/tokens';

import { Tile, TileLabel } from '@/components/bento';
import type { Grade, ReviewQueueItem } from '@/hooks/useReview';
import { decisionText, fitReasons, strategyLabel } from '@/lib/decisionText';
import { currencyOf, money, signedMoney } from '@/lib/format';
import { CompanyLogo } from './CompanyLogo';
import { instrument } from './companies';
import { PressScale } from './MotionPrimitives';
import { Paper } from './Paper';
import { type, useInk, useIsDark, useReduced, useReveal } from './style';

export function Progress({ graded, total }: { graded: number; total: number }) {
  const ink = useInk();
  const sweep = useReveal(String(graded) + '/' + total, 320, true);
  if (!total) return null;
  const count = Math.min(24, total);
  const pct = Math.round((100 * graded) / total);
  return (
    <View style={styles.progress}>
      <View style={type.row}>
        <Text style={[styles.progressText, { color: ink.textPrimary }]}>
          {graded} of {total} reviewed
        </Text>
        <Text style={[styles.progressMeta, { color: ink.textSecondary }]}>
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
            <View
              key={i}
              style={[
                styles.segment,
                { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
              ]}
            >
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
  try {
    const d = new Date(s);
    if (!Number.isFinite(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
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
  const dark = useIsDark();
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
  const company = instrument(item.symbol).company;
  const tone = pnl != null && pnl < 0 ? 'peach' : 'gold';
  const p = paperTones[dark ? 'dark' : 'light'][tone];
  const signals = fitReasons(item.selectorRationale);
  const fit = Math.max(0, Math.min(100, Math.round(item.selectorConfidence * 100)));
  const reveal = useReveal(item.decisionId, 240);
  const exitLabel = item.closeReason
    ? (exits[item.closeReason] ?? strategyLabel(item.closeReason))
    : null;
  const muted = [type.label, { color: ink.textSecondary }];

  return (
    <Tile className="gap-4 p-5">
      <View style={type.row}>
        <View style={styles.identity}>
          <CompanyLogo size={44} symbol={item.symbol} />
          <View style={styles.ticker}>
            <Text selectable numberOfLines={1} style={[styles.symbol, { color: ink.textPrimary }]}>
              {company?.name ?? item.symbol}
            </Text>
            <Text style={[styles.subTicker, { color: ink.textSecondary }]} numberOfLines={1}>
              {company ? `${item.symbol} · ` : ''}
              {strategyLabel(item.side.toLowerCase())}
              {item.fillQty != null ? ' · ' + item.fillQty.toLocaleString() : ''}
              {item.fillAvgPrice != null ? ' @ ' + money(item.fillAvgPrice, currency, 2) : ''}
            </Text>
          </View>
        </View>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel="Full decision"
          haptic="light"
          onPress={() => router.push('/decision/' + item.decisionId)}
          style={[
            styles.fullBtn,
            { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
          ]}
        >
          <Text style={[styles.fullBtnLabel, { color: ink.textPrimary }]}>Trace</Text>
          <ArrowUpRight size={15} color={ink.textPrimary} />
        </PressScale>
      </View>

      {/* Daybook Page 14 luminous warm gold/peach summary wave card */}
      <GestureDetector gesture={Gesture.Race(pan, skip)} touchAction="pan-y">
        <Reanimated.View style={[styles.result, { borderColor: p.border }, move]}>
          <Paper tone={tone} variant="waveA" />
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
            <Svg width={214} height={240} aria-hidden>
              {Array.from({ length: 14 }, (_, i) => (
                <Ellipse
                  key={i}
                  cx={145}
                  cy={118}
                  rx={46 + i * 4}
                  ry={58 + i * 6}
                  rotation={i * 3}
                  origin="145,118"
                  stroke={p.ink}
                  strokeOpacity={dark ? 0.14 : 0.12}
                  strokeWidth={1}
                  fill="none"
                />
              ))}
            </Svg>
          </Animated.View>
          <Text style={[styles.resultEyebrow, { color: p.muted }]}>Gross realized P&amp;L</Text>
          <Text
            adjustsFontSizeToFit
            numberOfLines={1}
            style={[styles.amount, { color: p.ink }]}
          >
            {signedMoney(pnl, currency, 2)}
          </Text>
          {exitLabel ? (
            <View style={[styles.exitChip, { backgroundColor: p.badgeBg, borderColor: p.border }]}>
              <Text style={[styles.exitChipText, { color: p.badgeInk }]}>{exitLabel}</Text>
            </View>
          ) : null}
        </Reanimated.View>
      </GestureDetector>

      {/* Clean hairline-divided profit & exit breakdown rows */}
      <View style={[styles.breakdown, { borderTopColor: ink.hairline, borderBottomColor: ink.hairline }]}>
        <BreakdownRow label="Decision" value={stamp(item.triggeredAt)} first />
        {item.closedAt ? <BreakdownRow label="Closed" value={stamp(item.closedAt)} /> : null}
        {exitLabel ? <BreakdownRow label="Exit" value={exitLabel} /> : null}
        {item.selectedStrategy ? (
          <BreakdownRow
            label="Strategy fit"
            value={`${strategyLabel(item.selectedStrategy)} · ${fit}%`}
            accent
          />
        ) : null}
        {item.regime ? (
          <BreakdownRow label="Market" value={strategyLabel(item.regime)} />
        ) : null}
      </View>

      {signals.length > 0 ? (
        <Text style={[styles.signals, { color: ink.textSecondary }]}>{signals.join(' · ')}</Text>
      ) : null}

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

function BreakdownRow({
  label,
  value,
  first = false,
  accent = false,
}: {
  label: string;
  value: string;
  first?: boolean;
  accent?: boolean;
}) {
  const ink = useInk();
  return (
    <View
      style={[
        styles.breakdownRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline },
      ]}
    >
      <Text style={[styles.breakdownLabel, { color: ink.textTertiary }]}>{label}</Text>
      <Text
        numberOfLines={1}
        style={[
          styles.breakdownValue,
          { color: accent ? ink.accentText : ink.textPrimary },
        ]}
      >
        {value}
      </Text>
    </View>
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
  const isGood = grade === 'good';
  const isBad = grade === 'bad';
  const Icon = isGood ? Check : isBad ? X : ChevronsRight;
  const label = isGood ? 'Good call' : isBad ? 'Bad call' : 'Skip';
  const color = isGood ? ink.mint : isBad ? ink.rose : ink.textSecondary;
  const backgroundColor = isGood ? ink.mintSubtle : isBad ? ink.roseSubtle : ink.bgTileInset;
  const borderColor = isGood ? ink.mint : isBad ? ink.rose : ink.borderStrong;

  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={grade === 'skip' ? 'Skip this trade' : 'Mark as ' + label.toLowerCase()}
      disabled={disabled}
      onPress={onPress}
      haptic={grade === 'skip' ? 'selection' : 'medium'}
      scaleTo={0.95}
      containerStyle={styles.verdict}
      style={[
        styles.action,
        disabled && styles.actionDisabled,
        {
          backgroundColor,
          borderColor,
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
    </PressScale>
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
  progressText: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  progressMeta: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  track: { flexDirection: 'row', gap: 5 },
  segment: {
    flex: 1,
    height: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  fill: { height: 7, borderRadius: 999 },
  identity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
  ticker: { flex: 1, minWidth: 0, gap: 2 },
  symbol: {
    fontFamily: 'Figtree',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
  },
  subTicker: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  fullBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  fullBtnLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  result: {
    padding: 22,
    gap: 8,
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  art: { position: 'absolute', right: -64, top: -54, opacity: 0.45 },
  resultEyebrow: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  amount: {
    fontFamily: 'Newsreader',
    fontSize: 44,
    lineHeight: 48,
    letterSpacing: -1.4,
    fontVariant: ['tabular-nums'],
    paddingTop: 2,
  },
  exitChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 2,
  },
  exitChipText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  breakdown: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  breakdownRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
  },
  breakdownLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  breakdownValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  signals: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 19,
  },
  thesis: { gap: 4 },
  controls: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  verdict: { flex: 1, flexBasis: 0, minWidth: 0 },
  action: {
    minHeight: 58,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  iconSlot: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '600',
    textAlign: 'center',
    width: '100%',
    includeFontPadding: false,
  },
  actionDisabled: { opacity: 0.5 },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
