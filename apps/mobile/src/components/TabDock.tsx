import { StyleSheet } from 'react-native';
import type { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Platform, Pressable, Text, View } from 'react-native';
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
  const slot = width / state.routes.length;
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => {
    const position = slot * state.index;
    if (reduced !== false) {
      offset.setValue(position);
      return;
    }
    const anim = Animated.timing(offset, {
      toValue: position,
      duration: 210,
      easing: ease,
      useNativeDriver: driver,
    });
    anim.start();
    return () => anim.stop();
  }, [offset, reduced, slot, state.index]);
  if (wide || typing) return null;
  // Let the rounded tray extend into the inset while keeping controls clear.
  const installed = Platform.OS === 'web' && typeof document !== 'undefined' &&
    document.documentElement.classList.contains('installed');
  return (
    <View
      style={[
        styles.tray,
        {
          paddingBottom: Math.max(9, insets.bottom - (installed ? 12 : 0)),
          paddingLeft: Math.max(insets.left, 10),
          paddingRight: Math.max(insets.right, 10),
          backgroundColor: ink.bgCanvas,
        },
      ]}
    >
      <View style={[styles.surface, { backgroundColor: ink.bgTile, borderColor: ink.hairline }]}>
        <View
          accessibilityRole="tablist"
          onLayout={(e) => measure(e.nativeEvent.layout.width)}
          style={styles.row}
        >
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
          {state.routes.map((route, index) => {
            const focused = state.index === index;
            const { options } = descriptors[route.key];
            const title = options.title ?? route.name;
            const color = focused ? ink.accentText : ink.textSecondary;
            return (
              <Pressable
                key={route.key}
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
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 54,
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 3,
                  transform: [{ scale: pressed && !reduced ? 0.95 : 1 }],
                })}
              >
                {options.tabBarIcon?.({ focused, color, size: 21 })}
                <Text
                  allowFontScaling={false}
                  numberOfLines={1}
                  style={[
                    styles.label,
                    focused ? styles.selected : styles.normal,
                    slot > 0 && slot < 62 ? styles.small : styles.regular,
                    { color },
                  ]}
                >
                  {title}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tray: { paddingTop: 7 },
  surface: { borderWidth: 1, borderRadius: 26, padding: 5 },
  row: { flexDirection: 'row' },
  highlight: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: 21 },
  small: { fontSize: 11 },
  regular: { fontSize: 12 },
  selected: { fontWeight: '600' },
  normal: { fontWeight: '500' },
  label: { fontFamily: 'Figtree', lineHeight: 16 },
});
