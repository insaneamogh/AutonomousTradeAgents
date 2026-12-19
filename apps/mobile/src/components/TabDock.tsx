import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import type { Tabs } from 'expo-router';
import { useEffect, useId, useRef, useState, type ComponentProps } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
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
  const svgId = useId().replace(/[^a-z0-9]/gi, '');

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
      withTiming(1.11, { duration: 110, easing: Easing.out(Easing.quad) }),
      withSpring(1, { damping: 14, stiffness: 280, mass: 0.7 }),
    );
    stretchY.value = withSequence(
      withTiming(0.94, { duration: 110, easing: Easing.out(Easing.quad) }),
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
  const lensWidth = slot > 0 ? slot + 10 : 0;
  const webBackdrop =
    Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(26px) saturate(190%)', WebkitBackdropFilter: 'blur(26px) saturate(190%)' } as unknown as ViewStyle)
      : undefined;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dockHost,
        {
          paddingBottom: Math.max(8, bottomInset > 0 ? bottomInset - 6 : 10),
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
          <Svg
            aria-hidden={true}
            width="100%"
            height="100%"
            style={StyleSheet.absoluteFill}
            preserveAspectRatio="none"
          >
            <Defs>
              <LinearGradient id={`barSheen${svgId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={g.prismWhite} stopOpacity={dark ? 0.16 : 0.65} />
                <Stop offset="28%" stopColor={g.prismWhite} stopOpacity={0} />
                <Stop offset="88%" stopColor={g.barOuterBorder} stopOpacity={0.04} />
                <Stop offset="100%" stopColor={g.prismWhite} stopOpacity={dark ? 0.12 : 0.36} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#barSheen${svgId})`} />
          </Svg>
        </View>

        {/* Tabs + slightly taller overlapping Liquid Glass active lens */}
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
                  shadowColor: g.lensShadow,
                },
                lensAnimated,
              ]}
            >
              <View style={[styles.lensClip, webBackdrop]}>
                {Platform.OS !== 'web' ? (
                  <BlurView
                    intensity={dark ? 32 : 42}
                    tint={dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
                {/* Inner glass body + specular prismatic chromatic rim */}
                <Svg
                  aria-hidden={true}
                  width="100%"
                  height="100%"
                  style={StyleSheet.absoluteFill}
                  viewBox="0 0 120 74"
                  preserveAspectRatio="none"
                >
                  <Defs>
                    <LinearGradient id={`lensFill${svgId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                      <Stop offset="0%" stopColor={g.lensInnerTop} stopOpacity={dark ? 0.28 : 0.92} />
                      <Stop offset="45%" stopColor={g.lensBg} stopOpacity={dark ? 0.16 : 0.55} />
                      <Stop offset="100%" stopColor={g.lensInnerBottom} stopOpacity={dark ? 0.24 : 0.72} />
                    </LinearGradient>
                    <RadialGradient id={`lensHighlight${svgId}`} cx="50%" cy="6%" r="60%">
                      <Stop offset="0%" stopColor={g.prismWhite} stopOpacity={dark ? 0.34 : 0.85} />
                      <Stop offset="100%" stopColor={g.prismWhite} stopOpacity={0} />
                    </RadialGradient>
                    <LinearGradient id={`prismTop${svgId}`} x1="0%" y1="0%" x2="100%" y2="100%">
                      <Stop offset="0%" stopColor={g.prismA} stopOpacity={dark ? 0.72 : 0.65} />
                      <Stop offset="26%" stopColor={g.prismWhite} stopOpacity={dark ? 0.75 : 0.95} />
                      <Stop offset="52%" stopColor={g.prismB} stopOpacity={dark ? 0.72 : 0.58} />
                      <Stop offset="78%" stopColor={g.prismC} stopOpacity={dark ? 0.58 : 0.50} />
                      <Stop offset="100%" stopColor={g.prismD} stopOpacity={dark ? 0.68 : 0.62} />
                    </LinearGradient>
                  </Defs>
                  <Rect width="120" height="74" rx="37" fill={`url(#lensFill${svgId})`} />
                  <Rect width="120" height="74" rx="37" fill={`url(#lensHighlight${svgId})`} />
                  <Rect
                    x="1.2"
                    y="1.2"
                    width="117.6"
                    height="71.6"
                    rx="35.8"
                    fill="none"
                    stroke={`url(#prismTop${svgId})`}
                    strokeWidth={dark ? 2.2 : 2.0}
                  />
                  <Rect
                    x="3"
                    y="3"
                    width="114"
                    height="68"
                    rx="34"
                    fill="none"
                    stroke={g.prismWhite}
                    strokeOpacity={dark ? 0.18 : 0.7}
                    strokeWidth={0.8}
                  />
                </Svg>
              </View>
            </Animated.View>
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
                    {options.tabBarIcon?.({ focused, color, size: focused ? 22 : 20 })}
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
    left: -5,
    top: -6,
    bottom: -6,
    borderRadius: 999,
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.32,
        shadowRadius: 12,
      },
      web: {
        boxShadow: '0 6px 20px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.55)',
      },
      default: { elevation: 6 },
    }),
  },
  lensClip: {
    flex: 1,
    borderRadius: 999,
    overflow: 'hidden',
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
