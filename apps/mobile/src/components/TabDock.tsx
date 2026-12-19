import type { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useIsWide } from '@/lib/layout';
import { driver, ease, useInk, useReduced } from './daybook/style';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export function TabDock({ state, descriptors, emitter, navigateToTab, insets }: TabBarProps) {
  const ink = useInk();
  const wide = useIsWide();
  const reduced = useReduced();
  const [width, measure] = useState(0);
  const [typing, setTyping] = useState(false);
  const offset = useRef(new Animated.Value(0)).current;
  const hasPlaced = useRef(false);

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
      offset.stopAnimation();
      offset.setValue(targetOffset);
      return;
    }
    const anim = Animated.timing(offset, {
      toValue: targetOffset,
      duration: 210,
      easing: ease,
      useNativeDriver: driver,
    });
    anim.start(({ finished }) => {
      if (finished) offset.setValue(targetOffset);
    });
    return () => anim.stop();
  }, [offset, reduced, slot, targetOffset]);

  if (wide || typing) return null;

  // Apply the bottom inset once, outside the rounded bar.
  const bottomInset = Number.isFinite(insets?.bottom)
    ? Math.max(0, Math.min(insets.bottom, 48))
    : 0;
  const leftInset = Number.isFinite(insets?.left) ? Math.max(0, insets.left) : 0;
  const rightInset = Number.isFinite(insets?.right) ? Math.max(0, insets.right) : 0;

  return (
    <View
      style={[
        styles.tray,
        {
          paddingBottom: Math.max(9, bottomInset),
          paddingLeft: Math.max(leftInset, 10),
          paddingRight: Math.max(rightInset, 10),
          backgroundColor: ink.bgCanvas,
        },
      ]}
    >
      <View style={[styles.surface, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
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
          {slot > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.highlight,
                {
                  width: slot,
                  backgroundColor: ink.accentPrimary + '20',
                  transform: [{ translateX: offset }],
                },
              ]}
            />
          )}
          {state.routes.map((route, index) => {
            const focused = safeIndex === index;
            const { options } = descriptors[route.key] ?? { options: {} };
            const title = options.title ?? route.name;
            const color = focused ? ink.accentText : ink.textSecondary;
            // Keep flex layout on a plain View wrapper so RN 0.88 Fabric /
            // NativeWind cssInterop never drops flex: 1 from a Pressable callback.
            return (
              <View key={route.key} style={styles.item}>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityLabel={title}
                  accessibilityState={{ selected: focused }}
                  onPress={() => {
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
                  {({ pressed }) => (
                    <View
                      style={[
                        styles.tabInner,
                        pressed && reduced === false ? styles.pressed : undefined,
                      ]}
                    >
                      {options.tabBarIcon?.({ focused, color, size: 21 })}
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
                  )}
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
  tray: {
    paddingTop: 7,
    width: '100%',
    flexShrink: 0,
  },
  surface: {
    borderWidth: 1,
    borderRadius: 26,
    padding: 5,
    overflow: 'hidden',
    width: '100%',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    position: 'relative',
    width: '100%',
  },
  highlight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 21,
  },
  item: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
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
    paddingVertical: 5,
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: Platform.OS === 'web' ? 0.96 : 0.95 }],
  },
  small: { fontSize: 11 },
  regular: { fontSize: 12 },
  selected: { fontWeight: '600' },
  normal: { fontWeight: '500' },
  label: {
    fontFamily: 'Figtree',
    lineHeight: 16,
    textAlign: 'center',
    width: '100%',
  },
});
