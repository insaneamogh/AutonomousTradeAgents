/**
 * The equity line: drawn in once, morphs between ranges, and scrubs with a
 * crosshair. Press and hold, then drag; a selection tick marks each snapshot.
 * On the web the arrow keys step through the same points.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import type { AccountHistoryPoint } from '@app/shared-types';
import { haptic, useReduced } from '@app/ui/press';
import { formatMoney, type Currency } from '../home/format';
import { snapshotAt } from './progress';
import { type, useInk } from './style';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const SAMPLES = 60;

/** Heights at even time steps, so two ranges have comparable shapes. */
export function resample(xs: number[], ys: number[]) {
  let j = 0;
  return Array.from({ length: SAMPLES }, (_, i) => {
    const x = 5 + (349 * i) / (SAMPLES - 1);
    while (j < xs.length - 2 && xs[j + 1] < x) j++;
    const span = xs[j + 1] - xs[j] || 1;
    const t = Math.max(0, Math.min(1, (x - xs[j]) / span));
    return ys[j] + (ys[j + 1] - ys[j]) * t;
  });
}

export function ChartLine({
  points,
  selected,
  currency,
  timeLabel,
  onSelect,
  onStep,
}: {
  points: AccountHistoryPoint[];
  selected?: AccountHistoryPoint;
  currency: Currency;
  timeLabel: (iso: string) => string;
  onSelect: (stamp: string | undefined) => void;
  onStep: (delta: number) => void;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const [width, measure] = useState(0);
  const start = Date.parse(points[0].capturedAt);
  const span = Date.parse(points[points.length - 1].capturedAt) - start;
  const low = Math.min(...points.map((p) => p.equity));
  const high = Math.max(...points.map((p) => p.equity));
  const px = (p: AccountHistoryPoint) => 5 + (349 * (Date.parse(p.capturedAt) - start)) / span;
  const y = (v: number) => (high === low ? 73 : 136 - (124 * (v - low)) / (high - low));
  const xs = points.map(px);
  const ys = points.map((p) => y(p.equity));
  const path = points.map((_, i) => (i ? 'L' : 'M') + xs[i] + ' ' + ys[i]).join(' ');

  // ── Morph ─────────────────────────────────────────────────────
  const shape = resample(xs, ys);
  const from = useSharedValue(shape);
  const to = useSharedValue(shape);
  const morph = useSharedValue(1);
  const exact = useSharedValue(path);
  useEffect(() => {
    if (exact.value === path) return;
    exact.value = path;
    from.value = to.value.map((v, i) => from.value[i] + (v - from.value[i]) * morph.value);
    to.value = shape;
    if (reduced !== false) {
      morph.value = 1;
      return;
    }
    morph.value = 0;
    morph.value = withTiming(1, { duration: 240 });
    // `shape` is derived from `path`.
  }, [path, reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  const lineProps = useAnimatedProps(() => {
    if (morph.value >= 1) return { d: exact.value };
    let d = '';
    for (let i = 0; i < to.value.length; i++) {
      const v = from.value[i] + (to.value[i] - from.value[i]) * morph.value;
      d += (i ? 'L' : 'M') + (5 + (349 * i) / (to.value.length - 1)) + ' ' + v;
    }
    return { d };
  });
  const areaProps = useAnimatedProps(() => {
    let d = '';
    if (morph.value >= 1) d = exact.value;
    else
      for (let i = 0; i < to.value.length; i++) {
        const v = from.value[i] + (to.value[i] - from.value[i]) * morph.value;
        d += (i ? 'L' : 'M') + (5 + (349 * i) / (to.value.length - 1)) + ' ' + v;
      }
    return { d: d + ' L354 148 L5 148 Z' };
  });

  // ── Draw-in, once: a transform-only wipe ──────────────────────
  const drawn = useSharedValue(1);
  const wiped = useRef(false);
  useEffect(() => {
    if (wiped.current || !width || reduced !== false) return;
    wiped.current = true;
    drawn.value = 0;
    drawn.value = withTiming(1, { duration: 520 });
  }, [width, reduced, drawn]);
  const clip = useAnimatedStyle(
    () => ({ transform: [{ translateX: -width * (1 - drawn.value) }] }),
    [width],
  );
  const counter = useAnimatedStyle(
    () => ({ transform: [{ translateX: width * (1 - drawn.value) }] }),
    [width],
  );

  // ── Scrub ─────────────────────────────────────────────────────
  const last = useRef<string | undefined>(undefined);
  const scrub = (x: number) => {
    if (!width) return;
    const stamp = snapshotAt(points, ((x / width) * 360 - 5) / 349)?.capturedAt;
    if (stamp === last.current) return;
    last.current = stamp;
    haptic('selection');
    onSelect(stamp);
  };
  const release = () => {
    last.current = undefined;
    onSelect(undefined);
  };
  const pan = Gesture.Pan()
    .activateAfterLongPress(140)
    .onStart((e) => runOnJS(scrub)(e.x))
    .onUpdate((e) => runOnJS(scrub)(e.x))
    .onFinalize((_e, success) => {
      if (success) runOnJS(release)();
    });

  const at = selected ?? points[points.length - 1];
  const cx = px(at);
  const color = ink.accentPrimary;
  const webKeys =
    Platform.OS === 'web'
      ? ({
          tabIndex: 0,
          'aria-valuetext': `${timeLabel(at.capturedAt)}, ${formatMoney(at.equity, currency, 2)}`,
          onKeyDown: (e: { key: string; preventDefault: () => void }) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              onStep(e.key === 'ArrowLeft' ? -1 : 1);
            } else if (e.key === 'Escape') onSelect(undefined);
          },
          onPointerMove: (e: { nativeEvent: { pointerType: string; offsetX: number } }) => {
            if (e.nativeEvent.pointerType === 'mouse') scrub(e.nativeEvent.offsetX);
          },
          onPointerLeave: release,
        } as object)
      : undefined;

  return (
    <View>
      <Text style={[type.label, styles.readout, { color: ink.textSecondary }]}>
        {selected
          ? `${timeLabel(selected.capturedAt)} · ${formatMoney(selected.equity, currency, 2)}`
          : 'Press and drag to inspect'}
      </Text>
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`Equity from ${formatMoney(points[0].equity, currency, 2)} to ${formatMoney(points[points.length - 1].equity, currency, 2)}`}
          accessibilityValue={{
            text: `${timeLabel(at.capturedAt)}, ${formatMoney(at.equity, currency, 2)}`,
          }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) =>
            onStep(e.nativeEvent.actionName === 'increment' ? 1 : -1)
          }
          onLayout={(e) => measure(e.nativeEvent.layout.width)}
          style={styles.clip}
          {...webKeys}
        >
          <Animated.View style={[styles.clip, clip]}>
            <Animated.View style={counter} pointerEvents="none">
              <Svg width="100%" height={148} viewBox="0 0 360 148" preserveAspectRatio="none">
                <Defs>
                  <LinearGradient id="equityFill" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={color} stopOpacity=".34" />
                    <Stop offset="1" stopColor={color} stopOpacity=".01" />
                  </LinearGradient>
                </Defs>
                <Path d="M5 12H354 M5 74H354 M5 136H354" stroke={ink.hairline} />
                <AnimatedPath animatedProps={areaProps} fill="url(#equityFill)" />
                <AnimatedPath
                  animatedProps={lineProps}
                  stroke={color}
                  fill="none"
                  strokeWidth={2.4}
                  strokeLinejoin="round"
                />
                {selected && (
                  <Path
                    d={'M' + cx + ' 5V142'}
                    stroke={ink.textSecondary}
                    strokeDasharray="4 4"
                  />
                )}
                <Circle
                  cx={cx}
                  cy={y(at.equity)}
                  r={5}
                  fill={color}
                  stroke={ink.bgCanvas}
                  strokeWidth={2}
                />
              </Svg>
            </Animated.View>
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  readout: { fontVariant: ['tabular-nums'] },
});
