import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import type { Tabs } from 'expo-router';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { glass } from '@app/ui/tokens';
import { useIsWide } from '@/lib/layout';
import { useIsDark, useReduced } from './daybook/style';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

const LIQUID_SPRING = { damping: 18, stiffness: 260, mass: 0.85 };

export function TabDock({ state, descriptors, emitter, navigateToTab, insets }: TabBarProps) {
  const dark = useIsDark();
  const g = glass[dark ? 'dark' : 'light'];
  const wide = useIsWide();
  const reduced = useReduced();
  const [width, measure] = useState(0);
  const [typing, setTyping] = useState(false);
  const hasPlaced = useRef(false);

  const offset = useSharedValue(0);
  const stretchX = useSharedValue(1);
  const stretchY = useSharedValue(1);

  const count = Math.max(1, state.routes.length);
  const safeIndex = Math.max(0, Math.min(count - 1, state.index));
  const slot = width > 0 ? width / count : 0;
  const maxOffset = Math.max(0, width - slot);
  const targetOffset = slot > 0 ? Math.max(0, Math.min(maxOffset, slot * safeIndex)) : 0;

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (slot <= 0) return;
    if (!hasPlaced.current || reduced !== false) {
      hasPlaced.current = true;
      offset.value = targetOffset;
      stretchX.value = 1;
      stretchY.value = 1;
      return;
    }
    // Apple Fitness Liquid Glass slide + elastic surface-tension stretch
    offset.value = withSpring(targetOffset, LIQUID_SPRING);
    stretchX.value = withSequence(
      withTiming(1.04, { duration: 110, easing: Easing.out(Easing.quad) }),
      withSpring(1, { damping: 14, stiffness: 280, mass: 0.7 }),
    );
    stretchY.value = withSequence(
      withTiming(0.98, { duration: 110, easing: Easing.out(Easing.quad) }),
      withSpring(1, { damping: 15, stiffness: 300, mass: 0.7 }),
    );
  }, [offset, reduced, slot, stretchX, stretchY, targetOffset]);

  const lensAnimated = useAnimatedStyle(() => ({
    transform: [
      { translateX: offset.value },
      { scaleX: stretchX.value },
      { scaleY: stretchY.value },
    ],
  }));

  if (wide || typing) return null;

  // Apply the bottom inset once, outside the floating glass capsule.
  const bottomInset = Number.isFinite(insets?.bottom)
    ? Math.max(0, Math.min(insets.bottom, 34))
    : 0;
  const leftInset = Number.isFinite(insets?.left) ? Math.max(0, insets.left) : 0;
  const rightInset = Number.isFinite(insets?.right) ? Math.max(0, insets.right) : 0;
  const lensWidth = slot > 0 ? slot : 0;
  const webBackdrop =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(26px) saturate(0%)',
          WebkitBackdropFilter: 'blur(26px) saturate(0%)',
        } as unknown as ViewStyle)
      : undefined;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dockHost,
        {
          paddingBottom: Math.max(8, bottomInset > 0 ? bottomInset - 12 : 10),
          paddingLeft: Math.max(leftInset, 14),
          paddingRight: Math.max(rightInset, 14),
        },
      ]}
    >
      <View
        style={[
          styles.outerShadow,
          {
            shadowColor: g.barShadow,
          },
        ]}
      >
        {/* Frosted glass outer pill (clipped to capsule radius) */}
        <View
          pointerEvents="none"
          style={[
            styles.glassTrack,
            {
              backgroundColor: g.barBg,
              borderColor: g.barBorder,
            },
            webBackdrop,
          ]}
        >
          {Platform.OS !== 'web' ? (
            <BlurView
              intensity={dark ? 52 : 70}
              tint={dark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </View>

        <View
          accessibilityRole="tablist"
          onLayout={(e) => {
            const next = e.nativeEvent.layout.width;
            if (Number.isFinite(next) && next > 0 && Math.abs(next - width) > 0.5) {
              measure(next);
            }
          }}
          style={styles.row}
        >
          {lensWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.lens,
                {
                  width: lensWidth,
                  backgroundColor: g.lensBg,
                },
                lensAnimated,
              ]}
            />
          ) : null}

          {state.routes.map((route, index) => {
            const focused = safeIndex === index;
            const { options } = descriptors[route.key] ?? { options: {} };
            const title = options.title ?? route.name;
            const color = focused ? g.activeInk : g.idleInk;
            return (
              <View key={route.key} style={styles.item}>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityLabel={title}
                  accessibilityState={{ selected: focused }}
                  onPress={() => {
                    if (Platform.OS !== 'web') {
                      void Haptics.selectionAsync().catch(() => {});
                    }
                    const event = emitter.emit({
                      type: 'tabPress',
                      target: route.key,
                      canPreventDefault: true,
                    });
                    if (!focused && !event.defaultPrevented) navigateToTab(route.key);
                  }}
                  onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
                  style={styles.tab}
                >
                  <View style={styles.tabInner}>
                    {options.tabBarIcon?.({ focused, color, size: 22 })}
                    <Text
                      allowFontScaling={false}
                      numberOfLines={1}
                      style={[
                        styles.label,
                        focused ? styles.selected : styles.normal,
                        slot > 0 && slot < 74 ? styles.small : styles.regular,
                        { color },
                      ]}
                    >
                      {title}
                    </Text>
                  </View>
                </Pressable>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dockHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    alignItems: 'center',
  },
  outerShadow: {
    width: '100%',
    maxWidth: 460,
    borderRadius: 999,
    padding: 4,
    position: 'relative',
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.28,
        shadowRadius: 24,
      },
      web: {
        boxShadow: '0 12px 34px rgba(0,0,0,0.20), 0 2px 6px rgba(0,0,0,0.08)',
      },
      default: { elevation: 12 },
    }),
  },
  glassTrack: {
    ...StyleSheet.absoluteFill,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    position: 'relative',
    width: '100%',
    overflow: 'visible',
  },
  lens: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
  },
  item: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    zIndex: 2,
  },
  tab: {
    width: '100%',
    minHeight: 54,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tabInner: {
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 2,
    paddingVertical: 6,
  },
  small: { fontSize: 10.5 },
  regular: { fontSize: 11.5 },
  selected: { fontWeight: '700' },
  normal: { fontWeight: '500' },
  label: {
    fontFamily: 'Figtree',
    lineHeight: 14,
    textAlign: 'center',
    width: '100%',
  },
});
