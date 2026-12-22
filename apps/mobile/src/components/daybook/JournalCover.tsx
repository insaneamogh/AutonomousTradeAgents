import { useEffect, useId, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useMarketSession } from '@/hooks/useMarketSession';
import { RollingNumber } from './RollingNumber';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { MessageCircle } from 'lucide-react-native';
import { PressScale } from './MotionPrimitives';
import { GrossResult } from './GrossResult';
import { type, useInk, useIsDark, useReduced } from './style';

// Cut-paper ridges and a sun whose position is today's US session: it rises
// after the open, peaks midday and sets at the close. A moon means closed. No
// price data. The line under the figures says the same thing in words.
export interface Figure {
  text: string;
  value: number;
}

export function JournalCover({
  equity,
  movement,
  onChat,
  scrollY,
}: {
  equity: Figure | null;
  movement: Figure | null;
  onChat: () => void;
  /** Scroll offset, for parallax. */
  scrollY: SharedValue<number>;
}) {
  const dark = useIsDark(),
    ink = useInk();
  const id = 'sky' + useId().replace(/[^a-z0-9]/gi, '');
  const session = useMarketSession();
  const reduced = useReduced();
  const night = !session.open;
  const sky = night ? (dark ? '#1C1B2E' : '#DEDCEE') : dark ? '#302B48' : '#ECE7FF';
  const glow = night ? (dark ? '#2C2A47' : '#CBC8E4') : dark ? '#74475F' : '#FFD7B0';
  // Arc across the right-hand side: low at the bells, high at midday.
  const sunX = night ? 0 : -44 + 56 * session.progress;
  const sunY = night ? 34 : 44 - 48 * Math.sin(Math.PI * session.progress);
  const rise = useSharedValue(0);
  const settled = useSharedValue(1);
  useEffect(() => {
    if (reduced !== false) return;
    settled.value = 0;
    settled.value = withTiming(1, { duration: 530 });
  }, [reduced, settled]);
  useEffect(() => {
    rise.value = reduced === false ? withTiming(sunY, { duration: 450 }) : sunY;
  }, [sunY, reduced, rise]);
  const depth = reduced === false ? 1 : 0;
  // On iOS an Svg keeps drawing its fills at its first size, and the card grows
  // when the figures load. The size in the key redraws the sky.
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const width = size?.width ?? '100%';
  const height = size?.height ?? '100%';
  const sunStyle = useAnimatedStyle(
    () => ({
      transform: [
        { translateX: sunX },
        {
          translateY:
            rise.value + (1 - settled.value) * 32 + depth * 0.4 * Math.max(0, scrollY.value),
        },
      ],
    }),
    [sunX, depth],
  );
  const ridgeStyle = useAnimatedStyle(
    () => ({ transform: [{ translateY: depth * 0.18 * Math.max(0, scrollY.value) }] }),
    [depth],
  );
  const chatFill = dark ? '#FFFFFF20' : '#FFFFFFB8';
  const far = dark ? '#68588F' : '#B3A4ED';
  const near = dark ? '#4B4475' : '#8A7BD1';
  return (
    <View style={[styles.cover, { backgroundColor: sky }]}>
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        onLayout={(e) => {
          const next = e.nativeEvent.layout;
          // A point over, so rounding never leaves a sliver of ridge uncovered.
          setSize({ width: next.width, height: next.height + 1 });
        }}
      >
        <Svg key={`sky-${height}`} width={width} height={height} style={styles.sky} aria-hidden>
          <Defs>
            <LinearGradient id={id} x1="20%" x2="100%" y1="80%" y2="10%">
              <Stop offset="0" stopColor={sky} />
              <Stop offset="1" stopColor={glow} />
            </LinearGradient>
          </Defs>
          <Rect height="100%" width="100%" fill={`url(#${id})`} />
        </Svg>
        <Animated.View style={[styles.sun, sunStyle]}>
          <Svg width={90} height={90} aria-hidden>
            {night ? (
              <Path
                d="M52 22A24 24 0 1 0 69 57A20 20 0 0 1 52 22Z"
                fill={dark ? '#CFCBEA' : '#FFFFFF'}
              />
            ) : (
              <>
                <Circle
                  cx={45}
                  cy={45}
                  r={44}
                  stroke={dark ? '#FFD690' : '#CE705D'}
                  opacity={0.45}
                  fill="none"
                />
                <Circle cx={45} cy={45} r={36} fill={dark ? '#FFC388' : '#F28366'} />
              </>
            )}
          </Svg>
        </Animated.View>
        <Animated.View style={[styles.ridges, ridgeStyle]}>
          <Svg
            width="100%"
            height="100%"
            viewBox="0 0 520 110"
            preserveAspectRatio="none"
            aria-hidden
          >
            <Path d="M0 110 Q90 105 190 67 T345 55 Q395 82 457 34 T540 11V112H0Z" fill={far} />
            <Path d="M45 110 Q110 78 213 89 T395 61 Q447 35 521 50V111H45Z" fill={near} />
            {Array.from({ length: 11 }, (_, i) => (
              <Path
                key={i}
                d={`M65 ${110 + i * 4} Q130 ${82 + i * 4} 220 ${93 + i * 4} T400 ${65 + i * 4} Q447 ${41 + i * 4} 521 ${56 + i * 4}`}
                fill="none"
                stroke="#FFFFFF"
                strokeOpacity={0.22}
                strokeWidth={0.8}
              />
            ))}
          </Svg>
        </Animated.View>
        <Svg key={`fade-${height}`} width={width} height={height} style={styles.sky} aria-hidden>
          <Defs>
            <LinearGradient id={id + 'fade'} x1="0%" x2="78%" y1="0%" y2="0%">
              <Stop offset="0.42" stopColor={sky} />
              <Stop offset="0.77" stopColor={sky} stopOpacity={0.87} />
              <Stop offset="1" stopColor={sky} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect height="100%" width="100%" fill={`url(#${id}fade)`} />
        </Svg>
      </View>
      <View style={styles.caption}>
        <Text
          accessibilityRole="header"
          style={[type.title, styles.heading, { color: ink.textPrimary }]}
        >
          Journal
        </Text>
        {equity && (
          <View style={styles.balance}>
            <Text style={[type.label, { color: ink.textSecondary }]}>Portfolio value</Text>
            <RollingNumber
              text={equity.text}
              value={equity.value}
              accessibilityLabel={`Portfolio value ${equity.text}`}
              style={[type.number, styles.value, { color: ink.textPrimary }]}
            />
            {movement && (
              <RollingNumber
                text={movement.text}
                value={movement.value}
                style={[type.body, { color: ink.textPrimary }]}
              />
            )}
          </View>
        )}
        <GrossResult />
        <Text style={[styles.session, { color: ink.textSecondary }]}>{session.label}</Text>
        <PressScale
          onPress={onChat}
          accessibilityRole="button"
          accessibilityLabel="Ask Morrow"
          containerStyle={styles.chatWrap}
          style={[styles.chat, { backgroundColor: chatFill }]}
        >
          <MessageCircle size={17} color={ink.accentText} />
          <Text style={[styles.chatText, { color: ink.textPrimary }]}>Ask Morrow</Text>
        </PressScale>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sky: { position: 'absolute', top: 0, left: 0 },
  cover: {
    overflow: 'hidden',
    borderRadius: 24,
    minHeight: 146,
    padding: 22,
    justifyContent: 'center',
    gap: 7,
  },
  chatWrap: { alignSelf: 'flex-start' },
  chatText: { fontFamily: 'Figtree', fontWeight: '600', fontSize: 15 },
  chat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    marginTop: 6,
  },
  session: { fontFamily: 'Figtree', fontSize: 12, lineHeight: 17 },
  sun: { position: 'absolute', right: '11%', top: 16 },
  ridges: { position: 'absolute', width: '65%', right: 0, bottom: 0, height: 110 },
  caption: { width: '70%', gap: 6 },
  heading: { fontSize: 32, letterSpacing: -1 },
  balance: { gap: 2, paddingVertical: 3 },
  value: { fontSize: 34, lineHeight: 40, fontWeight: '600', letterSpacing: -1.2 },
});
