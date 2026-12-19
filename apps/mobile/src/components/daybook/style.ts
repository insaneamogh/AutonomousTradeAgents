import { useColorScheme } from 'nativewind';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet } from 'react-native';
import { palette } from '@app/ui/tokens';
import { useThemeStore } from '@/stores/themeStore';

export function useIsDark() {
  const nwScheme = useColorScheme().colorScheme;
  const preference = useThemeStore((s) => s.preference);
  const resolved = useThemeStore((s) => s.resolved);
  // On web, trust themeStore's resolved mode so inline palette tokens can never
  // diverge from `.dark` on <html> if react-native-css-interop resets to 'system'.
  if (Platform.OS === 'web') {
    return resolved === 'dark';
  }
  if (preference === 'light') return false;
  if (preference === 'dark') return true;
  return nwScheme === 'dark';
}
export function useInk() {
  return palette[useIsDark() ? 'dark' : 'light'];
}
export const type = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  body: { fontFamily: 'Figtree', fontSize: 16, lineHeight: 22 },
  label: { fontFamily: 'Figtree', fontSize: 14, lineHeight: 19 },
  title: { fontFamily: 'Newsreader', fontSize: 27, letterSpacing: -0.8, paddingTop: 4 },
  number: { fontFamily: 'Figtree', fontVariant: ['tabular-nums'], fontSize: 22, letterSpacing: -0.6 },
  button: {
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 24,
    flexDirection: 'row',
    gap: 6,
  },
});
export function useReduced() {
  const [reduced, set] = useState<boolean>();
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (active) set(v);
      })
      .catch(() => {
        if (active) set(true);
      });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', set);
    return () => {
      active = false;
      sub?.remove();
    };
  }, []);
  return reduced;
}
export const driver = Platform.OS !== 'web';
export const ease = Easing.bezier(0.2, 0.75, 0.25, 1);
export function useReveal(key: string, duration: number, linear = false) {
  const reduced = useReduced();
  const value = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced === undefined) return;
    if (reduced) {
      value.setValue(1);
      return;
    }
    value.setValue(0);
    const animation = Animated.timing(value, {
      toValue: 1,
      duration,
      easing: linear ? (t) => Easing.linear(t) : ease,
      useNativeDriver: driver,
    });
    animation.start();
    return () => animation.stop();
  }, [duration, key, reduced, value, linear]);
  return value;
}
