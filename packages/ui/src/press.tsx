/**
 * The one press primitive: scale to 0.97 in ~100ms, critically damped spring
 * back, optional haptic. Haptics are for meaningful commits and selection
 * changes only, never plain navigation.
 *
 * `containerStyle` lays out the animated wrapper (flex, alignSelf);
 * `style` / `className` paint the pressable itself.
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable } from 'react-native';
import type { PressableProps, StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

/** Critically damped: damping = 2 * sqrt(stiffness * mass). No overshoot. */
export const SPRING = { stiffness: 320, mass: 0.8, damping: 32 };
export const PRESS_SCALE = 0.97;

export type HapticKind =
  | 'light'
  | 'medium'
  | 'heavy'
  | 'success'
  | 'warning'
  | 'error'
  | 'selection';

export function haptic(kind: HapticKind): void {
  if (Platform.OS === 'web') return;
  const { ImpactFeedbackStyle: impact, NotificationFeedbackType: note } = Haptics;
  try {
    const done =
      kind === 'selection'
        ? Haptics.selectionAsync()
        : kind === 'success'
          ? Haptics.notificationAsync(note.Success)
          : kind === 'warning'
            ? Haptics.notificationAsync(note.Warning)
            : kind === 'error'
              ? Haptics.notificationAsync(note.Error)
              : Haptics.impactAsync(
                  kind === 'medium' ? impact.Medium : kind === 'heavy' ? impact.Heavy : impact.Light,
                );
    void done?.catch(() => {});
  } catch {
    // Unavailable on simulators and some platforms.
  }
}

/** `undefined` until the OS answers; treat anything but `false` as reduced. */
export function useReduced() {
  const [reduced, set] = useState<boolean>();
  useEffect(() => {
    let active = true;
    const read = AccessibilityInfo.isReduceMotionEnabled?.();
    void read
      ?.then((v) => {
        if (active) set(v);
      })
      .catch(() => {
        if (active) set(true);
      });
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', set);
    return () => {
      active = false;
      sub?.remove();
    };
  }, []);
  return reduced;
}

// One listener for every button, read only inside press handlers, so a
// screen full of them never re-renders when the OS answers.
let stillness: boolean | undefined;
let watching = false;
function watchStillness() {
  if (watching) return;
  watching = true;
  const set = (v: boolean) => {
    stillness = v;
  };
  void AccessibilityInfo.isReduceMotionEnabled?.()
    ?.then(set)
    .catch(() => set(true));
  AccessibilityInfo.addEventListener?.('reduceMotionChanged', set);
}

export type PressScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  className?: string;
  haptic?: HapticKind;
};

export function PressScale({
  children,
  containerStyle,
  haptic: kind,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  ...rest
}: PressScaleProps) {
  useEffect(watchStillness, []);
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={[containerStyle, animated]}>
      <Pressable
        {...rest}
        disabled={disabled}
        onPressIn={(e) => {
          if (stillness === false && !disabled) {
            scale.value = withTiming(PRESS_SCALE, { duration: 100 });
          }
          onPressIn?.(e);
        }}
        onPressOut={(e) => {
          scale.value = stillness === false ? withSpring(1, SPRING) : 1;
          onPressOut?.(e);
        }}
        onPress={(e) => {
          if (kind && !disabled) haptic(kind);
          onPress?.(e);
        }}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
