import { ChevronDown } from 'lucide-react-native';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { PressScale, SPRING, haptic, useReduced } from '@app/ui/press';
import { useInk } from './style';

export { PressScale };

/** Shared list and disclosure transitions. Exits are faster than entrances. */
export const layoutShift = LinearTransition.duration(200);
export const expandIn = FadeIn.duration(220);
export const collapseOut = FadeOut.duration(140);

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
    x.value = withSpring(target, SPRING);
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
      style={[styles.segTrack, { backgroundColor: ink.bgTileInset, borderColor: ink.hairline }]}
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
            <PressScale
              accessibilityRole="button"
              accessibilityLabel={opt.label}
              accessibilityState={{ selected }}
              testID={testIDPrefix ? `${testIDPrefix}-${opt.value}` : undefined}
              onPress={() => {
                if (!selected) haptic('selection');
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
            </PressScale>
          </View>
        );
      })}
    </View>
  );
}

/** Scrolling filter chips of unequal width with one highlight that glides. */
export function SlidingChips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  const ink = useInk();
  const reduced = useReduced();
  const [slots, setSlots] = useState<Partial<Record<T, { x: number; width: number }>>>({});
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const slot = slots[value];

  useEffect(() => {
    if (!slot) return;
    const glide = reduced === false && width.value > 0;
    x.value = glide ? withTiming(slot.x, { duration: 210 }) : slot.x;
    width.value = glide ? withTiming(slot.width, { duration: 210 }) : slot.width;
  }, [slot, reduced, x, width]);

  const pill = useAnimatedStyle(() => ({
    width: width.value,
    transform: [{ translateX: x.value }],
  }));

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={styles.chips}>
        <Animated.View
          pointerEvents="none"
          style={[styles.chipPill, { backgroundColor: ink.cta }, pill]}
        />
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <View
              key={o.value}
              onLayout={(e) => {
                const { x: left, width: w } = e.nativeEvent.layout;
                setSlots((prev) =>
                  prev[o.value]?.x === left && prev[o.value]?.width === w
                    ? prev
                    : { ...prev, [o.value]: { x: left, width: w } },
                );
              }}
            >
              <PressScale
                accessibilityRole="button"
                accessibilityLabel={`Filter: ${o.label}`}
                accessibilityState={{ selected }}
                haptic={selected ? undefined : 'selection'}
                onPress={() => onChange(o.value)}
                style={[styles.chip, selected ? styles.chipOn : { borderColor: ink.hairline }]}
              >
                <Text
                  style={[styles.chipText, { color: selected ? ink.ctaLabel : ink.textSecondary }]}
                >
                  {o.label}
                </Text>
              </PressScale>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

export function AccordionCard({
  olive = false,
  icon: Icon,
  title,
  summary,
  badge,
  defaultOpen = false,
  children,
}: {
  olive?: boolean;
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  title: string;
  summary: string;
  badge?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const ink = useInk();
  const surface = olive ? ink.gainSubtle : ink.bgTile;
  const pill = olive ? ink.mintSubtle : ink.bgTileInset;
  const border = olive ? ink.mintSubtle : ink.hairline;
  const accent = olive ? ink.accentText : ink.textPrimary;
  const reduced = useReduced();
  const [open, setOpen] = useState(defaultOpen);
  const rotation = useSharedValue(defaultOpen ? 180 : 0);

  useEffect(() => {
    const target = open ? 180 : 0;
    if (reduced !== false) {
      rotation.value = target;
      return;
    }
    rotation.value = withSpring(target, SPRING);
  }, [open, reduced, rotation]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  return (
    <Animated.View
      layout={reduced === false ? layoutShift : undefined}
      style={[styles.gradCard, { borderColor: border, backgroundColor: surface }]}
    >
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}. ${summary}`}
        onPress={() => setOpen((v) => !v)}
        style={styles.gradHeader}
      >
        <View
          style={[
            styles.gradIconBadge,
            { backgroundColor: pill, borderColor: border },
          ]}
        >
          <Icon size={18} color={accent} strokeWidth={2} />
        </View>
        <View style={styles.gradTextCol}>
          <Text style={[styles.gradTitle, { color: ink.textPrimary }]}>{title}</Text>
          <Text numberOfLines={2} style={[styles.gradSummary, { color: ink.textSecondary }]}>
            {summary}
          </Text>
        </View>
        <View style={styles.gradRight}>
          {badge ? (
            <View style={[styles.gradBadge, { backgroundColor: pill }]}>
              <Text style={[styles.gradBadgeText, { color: accent }]}>{badge}</Text>
            </View>
          ) : null}
          <Animated.View
            style={[styles.gradChevron, { backgroundColor: pill }, chevronStyle]}
          >
            <ChevronDown size={18} color={accent} />
          </Animated.View>
        </View>
      </PressScale>

      {open ? (
        <Animated.View
          entering={reduced === false ? expandIn : undefined}
          exiting={reduced === false ? collapseOut : undefined}
          style={[styles.gradBody, { borderTopColor: border, backgroundColor: surface }]}
        >
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  chipPill: { position: 'absolute', left: 0, top: 2, bottom: 2, borderRadius: 999 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The gliding pill is this chip's fill, so its own outline steps back.
  chipOn: { borderColor: 'transparent' }, // eslint-disable-line react-native/no-color-literals
  chipText: { fontFamily: 'Figtree', fontSize: 14, fontWeight: '600' },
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
    minHeight: 80,
    paddingHorizontal: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  gradIconBadge: {
    width: 36,
    height: 36,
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
    fontSize: 20,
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
