/**
 * HapticPressable — Pressable that fires a haptic on press.
 *
 * Uses static style prop + optional spring press wrapper so RN 0.88 Fabric
 * and NativeWind cssInterop never drop flexDirection, padding, or alignment
 * when callers pass a `style={({ pressed }) => ...}` callback.
 *
 * Haptics policy (DESIGN.md §9):
 *   - Primary CTA → light
 *   - Approve trade → medium
 *   - Decline trade → light
 *   - Fills → success
 *   - Risk breach → warning
 *   - Drawdown breaker → error
 */

import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, View } from 'react-native';
import type { PressableProps, StyleProp, ViewStyle } from 'react-native';

type HapticKind = 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' | 'selection';

interface HapticPressableProps extends PressableProps {
  haptic?: HapticKind;
}

async function fire(kind: HapticKind): Promise<void> {
  try {
    switch (kind) {
      case 'light':
        return await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      case 'medium':
        return await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      case 'heavy':
        return await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      case 'success':
        return await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      case 'warning':
        return await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      case 'error':
        return await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      case 'selection':
        return await Haptics.selectionAsync();
    }
  } catch {
    // Haptics can be unavailable on simulators/web — fail silently.
  }
}

export function HapticPressable({
  haptic = 'light',
  onPress,
  style,
  children,
  ...rest
}: HapticPressableProps) {
  if (typeof style === 'function') {
    const styleFn = style;
    return (
      <Pressable
        onPress={(e) => {
          void fire(haptic);
          onPress?.(e);
        }}
        {...rest}
      >
        {(state) => (
          <View style={styleFn(state) as StyleProp<ViewStyle>}>
            {typeof children === 'function' ? children(state) : children}
          </View>
        )}
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={(e) => {
        void fire(haptic);
        onPress?.(e);
      }}
      style={StyleSheet.flatten(style)}
      {...rest}
    >
      {children}
    </Pressable>
  );
}
