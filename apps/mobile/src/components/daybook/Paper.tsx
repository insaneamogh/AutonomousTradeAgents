import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useColorScheme } from 'nativewind';

const swatches = {
  blue: ['#D3E4FF', '#1D304F'],
  peach: ['#FFDCCF', '#48261E'],
  gold: ['#FFE6B5', '#422D1D'],
  lilac: ['#E4D6FF', '#30204C'],
  pink: ['#FFDBED', '#462438'],
  cyan: ['#C4EFF5', '#173542'],
} as const;

export type PaperTone = keyof typeof swatches;

export function Paper({ tone }: { tone: PaperTone }) {
  const dark = useColorScheme().colorScheme === 'dark';
  const id = 'paper' + useId().replace(/[^a-z0-9]/gi, '');
  const [light, base] = swatches[tone];
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: dark ? base : light }]}>
      <Svg aria-hidden={true} width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0%" y1="0%" x2="100%" y2="70%">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={dark ? 0.03 : 0.6} />
            <Stop offset="65%" stopColor={light} stopOpacity={0} />
            <Stop offset="100%" stopColor={dark ? light : base} stopOpacity={dark ? 0.12 : 0.06} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
