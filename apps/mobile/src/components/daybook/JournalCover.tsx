import { useId } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { MessageCircle } from 'lucide-react-native';
import { PressScale } from './MotionPrimitives';
import { GrossResult } from './GrossResult';
import { type, useInk, useIsDark, useReveal } from './style';

// One moving sun and two cut-paper ridges, entirely decorative. No price data.
export function JournalCover({
  equity,
  movement,
  onChat,
}: {
  equity: string | null;
  movement: string | null;
  onChat: () => void;
}) {
  const dark = useIsDark(),
    ink = useInk();
  const id = 'sky' + useId().replace(/[^a-z0-9]/gi, '');
  const sunrise = useReveal('journal', 530);
  const sky = dark ? '#302B48' : '#ECE7FF';
  const chatFill = dark ? '#FFFFFF20' : '#FFFFFFB8';
  const far = dark ? '#68588F' : '#B3A4ED';
  const near = dark ? '#4B4475' : '#8A7BD1';
  return (
    <View style={[styles.cover, { backgroundColor: sky }]}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" aria-hidden>
          <Defs>
            <LinearGradient id={id} x1="20%" x2="100%" y1="80%" y2="10%">
              <Stop offset="0" stopColor={sky} />
              <Stop offset="1" stopColor={dark ? '#74475F' : '#FFD7B0'} />
            </LinearGradient>
          </Defs>
          <Rect height="100%" width="100%" fill={`url(#${id})`} />
        </Svg>
        <Animated.View
          style={[
            styles.sun,
            {
              transform: [
                { translateY: sunrise.interpolate({ inputRange: [0, 1], outputRange: [32, 0] }) },
              ],
            },
          ]}
        >
          <Svg width={90} height={90} aria-hidden>
            <Circle
              cx={45}
              cy={45}
              r={44}
              stroke={dark ? '#FFD690' : '#CE705D'}
              opacity={0.45}
              fill="none"
            />
            <Circle cx={45} cy={45} r={36} fill={dark ? '#FFC388' : '#F28366'} />
          </Svg>
        </Animated.View>
        <View style={styles.ridges}>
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
        </View>
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} aria-hidden>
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
            <Text
              adjustsFontSizeToFit
              numberOfLines={1}
              style={[type.number, styles.value, { color: ink.textPrimary }]}
            >
              {equity}
            </Text>
            {movement && <Text style={[type.body, { color: ink.textPrimary }]}>{movement}</Text>}
          </View>
        )}
        <GrossResult />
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
  sun: { position: 'absolute', right: '11%', top: 16 },
  ridges: { position: 'absolute', width: '65%', right: 0, bottom: 0, height: 110 },
  caption: { width: '70%', gap: 6 },
  heading: { fontSize: 32, letterSpacing: -1 },
  balance: { gap: 2, paddingVertical: 3 },
  value: { fontSize: 34, lineHeight: 40, fontWeight: '600', letterSpacing: -1.2 },
});
