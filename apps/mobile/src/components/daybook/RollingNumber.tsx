/**
 * A figure whose changed digits roll when the underlying value changes: up
 * for a rise, down for a fall. First paint is static (no count-up), reduced
 * motion swaps in place, and screen readers only ever get the final string.
 */
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useReduced } from '@app/ui/press';

export const ROLL_MS = 450;

export function RollingNumber({
  text,
  value,
  style,
  accessibilityLabel,
}: {
  /** The formatted figure to show. */
  text: string;
  /** The number behind it; only its direction of change is used. */
  value: number;
  style?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
}) {
  const reduced = useReduced();
  const [shown, setShown] = useState({ text, value, from: '', dir: 0, gen: 0 });
  if (shown.text !== text) {
    setShown({
      text,
      value,
      from: shown.text,
      dir: reduced === false && value !== shown.value ? Math.sign(value - shown.value) : 0,
      gen: shown.gen + 1,
    });
  }
  const chars = Array.from(shown.text);
  const before = Array.from(shown.from);
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={accessibilityLabel ?? text}>
      <View
        style={styles.row}
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {chars.map((char, i) => {
          // Position is counted from the right so digits keep their column.
          const column = chars.length - i;
          const previous = before[before.length - column] ?? ' ';
          const rolls = shown.dir !== 0 && previous !== char;
          return (
            <Digit
              key={`${column}-${rolls ? shown.gen : 's'}`}
              char={char}
              from={rolls ? previous : null}
              dir={shown.dir}
              style={style}
            />
          );
        })}
      </View>
    </View>
  );
}

function Digit({
  char,
  from,
  dir,
  style,
}: {
  char: string;
  from: string | null;
  dir: number;
  style?: StyleProp<TextStyle>;
}) {
  const [height, setHeight] = useState(0);
  const progress = useSharedValue(from === null ? 1 : 0);
  const started = useRef(false);
  useEffect(() => {
    if (from === null || !height || started.current) return;
    started.current = true;
    progress.value = withTiming(1, { duration: ROLL_MS, easing: Easing.bezier(0.22, 1, 0.36, 1) });
  }, [from, height, progress]);

  const incoming = useAnimatedStyle(
    () => ({
      opacity: from !== null && !height ? 0 : 1,
      transform: [{ translateY: dir * height * (1 - progress.value) }],
    }),
    [dir, height, from],
  );
  const outgoing = useAnimatedStyle(
    () => ({
      opacity: 1 - progress.value,
      transform: [{ translateY: -dir * height * progress.value }],
    }),
    [dir, height],
  );

  return (
    <View style={styles.cell} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      <Animated.View style={incoming}>
        <Text maxFontSizeMultiplier={1.4} style={[styles.figure, style]}>
          {char}
        </Text>
      </Animated.View>
      {from !== null ? (
        <Animated.View style={[StyleSheet.absoluteFill, outgoing]}>
          <Text maxFontSizeMultiplier={1.4} style={[styles.figure, style]}>
            {from}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { overflow: 'hidden' },
  figure: { fontVariant: ['tabular-nums'] },
});
