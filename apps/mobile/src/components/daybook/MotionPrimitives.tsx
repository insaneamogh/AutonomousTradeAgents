import * as Haptics from 'expo-haptics';
import { ChevronDown } from 'lucide-react-native';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { paperTones, type PaperTone } from '@app/ui/tokens';
import { Paper } from './Paper';
import { useInk, useIsDark, useReduced } from './style';

export const SPRING_SNAPPY = { damping: 20, stiffness: 360, mass: 0.75 };
export const SPRING_FLUID = { damping: 22, stiffness: 250, mass: 0.85 };
export const SPRING_PRESS = { damping: 16, stiffness: 420, mass: 0.55 };

function triggerHaptic(kind: 'light' | 'selection' | 'medium') {
  if (Platform.OS === 'web') return;
  try {
    if (kind === 'selection') {
      void Haptics.selectionAsync().catch(() => {});
    } else if (kind === 'medium') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  } catch {
    // Ignore unsupported platforms.
  }
}

/**
 * PressScale — RN 0.88 Fabric-safe pressable with Emil-Kowalski spring scale.
 * NEVER passes a callback to Pressable's `style` prop, so flexDirection,
 * padding, alignItems, and justifyContent always render faithfully on iOS.
 */
export function PressScale({
  children,
  style,
  containerStyle,
  scaleTo = 0.972,
  haptic,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  haptic?: 'light' | 'selection' | 'medium';
}) {
  const reduced = useReduced();
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  return (
    <Pressable
      disabled={disabled}
      style={containerStyle}
      onPressIn={(e) => {
        if (reduced === false && !disabled) {
          scale.value = withSpring(scaleTo, SPRING_PRESS);
          opacity.value = withTiming(0.88, { duration: 90 });
        }
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = withSpring(1, SPRING_PRESS);
        opacity.value = withTiming(1, { duration: 150 });
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic && !disabled) triggerHaptic(haptic);
        onPress?.(e);
      }}
      {...rest}
    >
      <Animated.View style={[style, animated]}>{children}</Animated.View>
    </Pressable>
  );
}

/** Soft-tinted rounded-square icon badge used across Daybook rows & traces. */
export function IconSquircle({
  icon: Icon,
  color,
  bg,
  size = 40,
  iconSize = 19,
  radius = 12,
  borderColor,
}: {
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  color: string;
  bg: string;
  size?: number;
  iconSize?: number;
  radius?: number;
  borderColor?: string;
}) {
  return (
    <View
      style={[
        styles.squircle,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: bg,
          borderColor: borderColor ?? bg,
        },
      ]}
    >
      <Icon size={iconSize} color={color} strokeWidth={2} />
    </View>
  );
}

/**
 * AnimatedBar — Smooth scaleX reveal for progress/exposure bars.
 */
export function AnimatedBar({
  pct,
  color,
  trackColor,
  height = 7,
  delay = 0,
}: {
  pct: number;
  color: string;
  trackColor: string;
  height?: number;
  delay?: number;
}) {
  const reduced = useReduced();
  const clamped = Math.max(0, Math.min(100, pct));
  const widthPct = useSharedValue(reduced === false ? 0 : clamped);

  useEffect(() => {
    if (reduced === false) {
      const timer = setTimeout(() => {
        widthPct.value = withTiming(clamped, {
          duration: 540,
          easing: Easing.bezier(0.22, 1, 0.36, 1),
        });
      }, delay);
      return () => clearTimeout(timer);
    }
    widthPct.value = clamped;
    return undefined;
  }, [clamped, delay, reduced, widthPct]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${widthPct.value}%`,
  }));

  return (
    <View style={[styles.barTrack, { height, backgroundColor: trackColor }]}>
      <Animated.View style={[styles.barFill, { height, backgroundColor: color }, fillStyle]} />
    </View>
  );
}

/**
 * SlidingSegmentedControl — Daybook pill track with spring-gliding active pill.
 */
export function SlidingSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  testIDPrefix,
}: {
  options: {
    value: T;
    label: string;
    icon?: ComponentType<{ size?: number; color?: string }>;
  }[];
  value: T;
  onChange: (next: T) => void;
  testIDPrefix?: string;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const [trackWidth, setTrackWidth] = useState(0);
  const count = Math.max(1, options.length);
  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const innerWidth = Math.max(0, trackWidth - 8);
  const segWidth = count > 0 ? innerWidth / count : 0;
  const x = useSharedValue(0);

  useEffect(() => {
    const target = segWidth * activeIndex;
    if (segWidth <= 0) return;
    if (reduced !== false) {
      x.value = target;
      return;
    }
    x.value = withSpring(target, SPRING_FLUID);
  }, [activeIndex, reduced, segWidth, x]);

  const pillStyle = useAnimatedStyle(() => ({
    width: segWidth,
    transform: [{ translateX: x.value }],
  }));

  return (
    <View
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (Number.isFinite(w) && w > 0 && Math.abs(w - trackWidth) > 0.5) {
          setTrackWidth(w);
        }
      }}
      style={[
        styles.segTrack,
        { backgroundColor: ink.bgTileInset, borderColor: ink.hairline },
      ]}
    >
      {segWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.segActivePill,
            {
              backgroundColor: ink.bgTile,
              borderColor: ink.borderStrong,
            },
            pillStyle,
          ]}
        />
      ) : null}
      {options.map((opt) => {
        const selected = opt.value === value;
        const Icon = opt.icon;
        return (
          <View key={opt.value} style={styles.segSlot}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={opt.label}
              accessibilityState={{ selected }}
              testID={testIDPrefix ? `${testIDPrefix}-${opt.value}` : undefined}
              onPress={() => {
                triggerHaptic('selection');
                onChange(opt.value);
              }}
              style={styles.segBtn}
            >
              {Icon ? (
                <Icon size={15} color={selected ? ink.accentPrimary : ink.textSecondary} />
              ) : null}
              <Text
                numberOfLines={1}
                style={[
                  styles.segLabel,
                  selected ? styles.segLabelActive : styles.segLabelIdle,
                  { color: selected ? ink.textPrimary : ink.textSecondary },
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

/**
 * GradientAccordionCard — Daybook luminous wave-gradient banner header
 * with large frosted icon badge + etched background watermark icon +
 * smooth spring expand/collapse. Ideal for Strategies & Agents sections.
 */
export function GradientAccordionCard({
  tone,
  variant = 'waveA',
  icon: Icon,
  title,
  summary,
  badge,
  defaultOpen = false,
  children,
}: {
  tone: PaperTone;
  variant?: 'waveA' | 'waveB' | 'waveC' | 'banner';
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  title: string;
  summary: string;
  badge?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const dark = useIsDark();
  const ink = useInk();
  const reduced = useReduced();
  const p = paperTones[dark ? 'dark' : 'light'][tone];
  const [open, setOpen] = useState(defaultOpen);
  const rotation = useSharedValue(defaultOpen ? 180 : 0);

  useEffect(() => {
    const target = open ? 180 : 0;
    if (reduced !== false) {
      rotation.value = target;
      return;
    }
    rotation.value = withSpring(target, SPRING_SNAPPY);
  }, [open, reduced, rotation]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  return (
    <View style={[styles.gradCard, { borderColor: p.border, backgroundColor: ink.bgTile }]}>
      <PressScale
        haptic="selection"
        scaleTo={0.985}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}. ${summary}`}
        onPress={() => setOpen((v) => !v)}
        style={styles.gradHeader}
      >
        <Paper tone={tone} variant={variant} />
        {/* Large etched background watermark icon */}
        <View pointerEvents="none" style={styles.watermark}>
          <Icon size={86} color={p.ink} strokeWidth={1.3} />
        </View>
        <View style={[styles.gradIconBadge, { backgroundColor: p.badgeBg, borderColor: p.border }]}>
          <Icon size={24} color={p.badgeInk} strokeWidth={2} />
        </View>
        <View style={styles.gradTextCol}>
          <Text style={[styles.gradTitle, { color: p.ink }]}>{title}</Text>
          <Text numberOfLines={2} style={[styles.gradSummary, { color: p.muted }]}>
            {summary}
          </Text>
        </View>
        <View style={styles.gradRight}>
          {badge ? (
            <View style={[styles.gradBadge, { backgroundColor: p.badgeBg }]}>
              <Text style={[styles.gradBadgeText, { color: p.badgeInk }]}>{badge}</Text>
            </View>
          ) : null}
          <Animated.View
            style={[
              styles.gradChevron,
              { backgroundColor: p.badgeBg },
              chevronStyle,
            ]}
          >
            <ChevronDown size={18} color={p.ink} />
          </Animated.View>
        </View>
      </PressScale>

      {open ? (
        <Animated.View
          entering={reduced === false ? FadeInDown.duration(220).springify().damping(22) : undefined}
          style={[styles.gradBody, { borderTopColor: ink.hairline, backgroundColor: ink.bgTile }]}
        >
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  squircle: {
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  barTrack: {
    width: '100%',
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFill: {
    borderRadius: 999,
  },
  segTrack: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: 1,
    padding: 4,
    position: 'relative',
    alignItems: 'stretch',
  },
  segActivePill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 12,
    borderWidth: 1,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.08,
        shadowRadius: 3,
      },
      web: {
        boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
      },
      default: { elevation: 1 },
    }),
  },
  segSlot: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  segBtn: {
    minHeight: 42,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  segLabel: {
    fontFamily: 'Figtree',
    fontSize: 13,
  },
  segLabelActive: { fontWeight: '600' },
  segLabelIdle: { fontWeight: '500' },
  gradCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  gradHeader: {
    minHeight: 96,
    paddingHorizontal: 18,
    paddingVertical: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    overflow: 'hidden',
    position: 'relative',
  },
  watermark: {
    position: 'absolute',
    right: -14,
    bottom: -18,
    opacity: 0.08,
  },
  gradIconBadge: {
    width: 50,
    height: 50,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  gradTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  gradTitle: {
    fontFamily: 'Newsreader',
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: -0.4,
  },
  gradSummary: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  gradRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 6,
    flexShrink: 0,
  },
  gradBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  gradBadgeText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  gradChevron: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 12,
  },
});
