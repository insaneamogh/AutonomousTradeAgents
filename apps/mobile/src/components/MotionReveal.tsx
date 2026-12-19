import { useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform } from 'react-native';

const barOrigin = 'left center';

/** Reveal new information once. Leave it readable if the OS preference is unavailable. */
export function MotionReveal({
  children,
  delay = 0,
  animate = true,
  bar = false,
  duration = bar ? 450 : 220,
  horizontal = 0,
  vertical = horizontal ? 0 : 8,
}: {
  children: ReactNode;
  delay?: number;
  animate?: boolean;
  bar?: boolean;
  duration?: number;
  horizontal?: number;
  vertical?: number;
}) {
  const value = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!animate) {
      value.setValue(1);
      return;
    }
    let cancelled = false;
    const finish = () => {
      cancelled = true;
      value.stopAnimation();
      value.setValue(1);
    };
    const play = (reduced: boolean) => {
      if (cancelled || reduced) {
        value.setValue(1);
        return;
      }
      value.setValue(0);
      Animated.timing(value, {
        delay,
        toValue: 1,
        duration,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (!cancelled && finished) value.setValue(1);
      });
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = (event: MediaQueryListEvent) => { if (event.matches) finish(); };
      preference.addEventListener('change', onChange);
      play(preference.matches);
      return () => {
        preference.removeEventListener('change', onChange);
        finish();
      };
    }
    const listener = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (reduced) => {
      if (reduced) finish();
    });
    void AccessibilityInfo.isReduceMotionEnabled?.()?.then(play).catch(finish);
    return () => {
      finish();
      listener?.remove();
    };
  }, [animate, duration, delay, value]);
  return (
    <Animated.View
      style={
        bar
          ? { transformOrigin: barOrigin, transform: [{ scaleX: value }] }
          : {
              opacity: value.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
              transform: [
                { translateX: value.interpolate({ inputRange: [0, 1], outputRange: [horizontal, 0] }) },
                { translateY: value.interpolate({ inputRange: [0, 1], outputRange: [vertical, 0] }) },
              ],
            }
      }
    >
      {children}
    </Animated.View>
  );
}
