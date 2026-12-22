import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { RotateCcw } from 'lucide-react-native';
import type { CouncilProgressResponse, ScanFunnelSweepDto } from '@app/shared-types';
import { useAutonomy } from '@/hooks/useAutonomy';
import { useScanFunnel } from '@/hooks/useScanFunnel';
import { type, useInk, useReduced, useReveal, ease, driver } from './style';
import { Paper } from './Paper';
import { councilState } from './progress';
import { plainHeadline } from '@/lib/autonomyCopy';
import { PressScale } from '@app/ui/press';

const scanBlue = '#33c2f3';
const styles = StyleSheet.create({
  refresh: { minHeight: 44, justifyContent: 'center' },
  paper: { borderRadius: 22, padding: 20, gap: 13, overflow: 'hidden', marginVertical: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 7 },
  cell: { width: '12.5%', paddingHorizontal: 3 },
  dot: { height: 13, borderRadius: 5 },
  dial: { width: 62, height: 62, alignItems: 'center', justifyContent: 'center' },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  strip: { flexDirection: 'row', gap: 5 },
  piece: { flex: 1, height: 30, borderRadius: 6, overflow: 'hidden' },
  filled: { flex: 1 },
  summary: { flex: 1, gap: 4 },
  caption: { flexWrap: 'wrap', flexDirection: 'row', gap: 12 },
});
export function SizingStrip({ qty, target }: { qty: number; target: number }) {
  const reduced = useReduced(),
    ink = useInk();
  const ratio = useRef(new Animated.Value(1)).current;
  const n = Math.min(16, Math.ceil(qty));
  useEffect(() => {
    const toValue = target / qty;
    if (reduced !== false) {
      ratio.setValue(toValue);
      return;
    }
    const transition = Animated.timing(ratio, {
      toValue,
      duration: 490,
      easing: ease,
      useNativeDriver: driver,
    });
    transition.start();
    return () => transition.stop();
  }, [qty, target, ratio, reduced]);
  return (
    <View style={styles.strip} accessibilityElementsHidden>
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={[styles.piece, { backgroundColor: ink.bgTile }]}>
          <Animated.View
            style={[
              styles.filled,
              {
                backgroundColor: ink.accentPrimary,
                opacity: ratio.interpolate({
                  inputRange: [i / n, (i + 1) / n],
                  outputRange: [0.1, 1],
                  extrapolate: 'clamp',
                }),
              },
            ]}
          />
        </View>
      ))}
    </View>
  );
}
function Sweep({ sweep: s }: { sweep: ScanFunnelSweepDto }) {
  const ink = useInk();
  const [replay, setReplay] = useState(0);
  const reduced = useReduced();
  const v = useReveal(s.generatedAt + String(replay), 1450, true);
  const n = Math.min(32, s.watchlistSize);
  const stages = [
    ['Scanned', s.watchlistSize],
    ['Passed screening', s.clearedMath],
    ['Sent for AI review', s.admittedToLlm],
  ] as const;
  return (
    <View style={styles.paper}>
      <Paper />
      <View style={type.row}>
        <View style={styles.summary}>
          <Text style={[type.title, { color: ink.textPrimary }]}>Market scan</Text>
          <Text style={[type.label, { color: ink.textSecondary }]}>
            {s.kind === 'triggered'
              ? 'Triggered scan'
              : s.kind === 'baseline'
                ? 'Baseline sweep'
                : 'Latest sweep'}{' '}
            · {new Date(s.generatedAt).toLocaleString()}
          </Text>
        </View>
        {!reduced && (
          <PressScale
            accessibilityLabel="Replay scan breakdown"
            accessibilityRole="button"
            onPress={() => setReplay((x) => x + 1)}
            style={styles.button}
          >
            <RotateCcw size={18} color={ink.accentPrimary} />
          </PressScale>
        )}
      </View>
      <View style={styles.grid}>
        {Array.from({ length: n }, (_, i) => {
          const rank = ((i + 0.5) * s.watchlistSize) / n;
          const threshold = rank > s.clearedMath ? 0.19 : 0.59;
          const start = threshold + (n - i) * 0.004;
          const lit = rank <= s.admittedToLlm;
          const opacity = lit
            ? 1
            : v.interpolate({
                inputRange: [start, start + 0.18],
                outputRange: [1, 0.14],
                extrapolate: 'clamp',
              });
          return (
            <View key={i} style={styles.cell}>
              <Animated.View
                style={[
                  styles.dot,
                  { backgroundColor: lit ? ink.accentPrimary : scanBlue, opacity },
                ]}
              />
            </View>
          );
        })}
      </View>
      <View style={styles.caption}>
        {stages.map(([label, value]) => (
          <View key={label}>
            <Text style={[type.number, { color: ink.textPrimary }]}>{value}</Text>
            <Text style={[type.label, { color: ink.textSecondary }]}>{label}</Text>
          </View>
        ))}
      </View>
      {Object.entries(s.cappedBreakdown).map(([reason, count]) => (
        <Text key={reason} style={[type.label, { color: ink.textSecondary }]}>
          {count} skipped · {reason.replaceAll('_', ' ').replace(/\bllm\b/gi, 'AI')}
        </Text>
      ))}
      {s.watchlistSize > 32 && (
        <Text style={[type.label, { color: ink.textSecondary }]}>
          Bars show proportions across the scan.
        </Text>
      )}
    </View>
  );
}
export function MarketScan() {
  const ink = useInk();
  const { data, isFetching, isError, refetch } = useScanFunnel();
  const universe = data?.universe;
  return (
    <View style={styles.summary}>
      {universe?.eligibleCount != null && universe.examinedCount != null && (
        <Text style={[type.body, { color: ink.textPrimary }]}>
          {universe.eligibleCount} of {universe.examinedCount} symbols eligible at the last universe
          update.
        </Text>
      )}
      {data?.sweep ? <Sweep sweep={data.sweep} /> : data ? <WaitingForScan /> : null}
      {isError && (
        <Text style={[type.body, { color: ink.textSecondary }]}>
          {data ? 'Refresh failed. Showing the previous scan.' : 'Unable to load the latest scan.'}
        </Text>
      )}
      <PressScale
        accessibilityRole="button"
        disabled={isFetching}
        onPress={() => void refetch()}
        style={styles.refresh}
      >
        <Text style={[type.body, { color: ink.accentText }]}>
          {isFetching ? 'Checking for scans…' : 'Refresh results'}
        </Text>
      </PressScale>
    </View>
  );
}

function WaitingForScan() {
  const { data } = useAutonomy();
  const ink = useInk();
  return (
    <View style={styles.summary}>
      <Text style={[type.body, { color: ink.textPrimary }]}>
        No scan recorded since the scanner started.
      </Text>
      <Text style={[type.label, { color: ink.textSecondary }]}>
        {data ? plainHeadline(data) : 'The next completed scan will show how many symbols passed screening.'}
      </Text>
      {data?.nextSweepAt && (
        <Text style={[type.label, { color: ink.textSecondary }]}>
          Next scan · {new Date(data.nextSweepAt).toLocaleString()}
        </Text>
      )}
    </View>
  );
}
const Arc = Animated.createAnimatedComponent(Circle);
function CouncilRing({ done, finished }: { done: number; finished: boolean }) {
  const reduced = useReduced(),
    ink = useInk();
  const offset = useRef(new Animated.Value(163.36)).current;
  useEffect(() => {
    // The seven possible nodes can short circuit. A terminal result closes
    // the ring, while the text always reports the actual recorded count.
    const toValue = finished ? 0 : 163.36 * (1 - done / 7);
    if (reduced !== false) {
      offset.setValue(toValue);
      return;
    }
    const animation = Animated.timing(offset, {
      toValue,
      duration: 400,
      useNativeDriver: false,
      easing: ease,
    });
    animation.start();
    return () => animation.stop();
  }, [finished, done, reduced, offset]);
  return (
    <View style={styles.dial}>
      <Svg style={StyleSheet.absoluteFill} width={62} height={62} viewBox="0 0 62 62">
        <Circle cx={31} cy={31} r={26} fill="none" stroke={ink.hairline} strokeWidth={5} />
        <Arc
          cx={31}
          cy={31}
          r={26}
          fill="none"
          stroke={ink.accentPrimary}
          strokeWidth={5}
          strokeLinecap="round"
          rotation="-90"
          origin="31,31"
          strokeDasharray={[163.36, 163.36]}
          strokeDashoffset={offset}
        />
      </Svg>
      <Text style={[type.number, { color: ink.textPrimary }]}>{done}</Text>
    </View>
  );
}
export function CouncilMeter({ data }: { data: CouncilProgressResponse | undefined }) {
  const ink = useInk();
  const { active, done, skipped } = councilState(data?.events ?? []);
  const v = useReveal(String(data?.events.length), 330);
  if (!data) return null;
  return (
    <View style={type.row}>
      <View style={styles.summary}>
        <Animated.Text
          accessibilityLiveRegion="polite"
          style={[
            type.body,
            {
              color: ink.accentPrimary,
              opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
            },
          ]}
        >
          {data.status === 'running'
            ? active || 'Waiting for next step'
            : data.status === 'failed'
              ? 'Run stopped'
              : (data.result?.finalAction ?? 'Complete')}
        </Animated.Text>
        <Text style={[type.label, { color: ink.textSecondary }]}>
          {done} completed · {skipped} skipped
        </Text>
      </View>
      <CouncilRing done={done + skipped} finished={data.status === 'completed'} />
    </View>
  );
}
