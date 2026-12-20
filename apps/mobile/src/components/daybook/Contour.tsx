import { Animated, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useReveal } from './style';

// Decorative contours on the trailing edge. No market data is plotted here.
export function Contour({ tone }: { tone: string }) {
  const progress = useReveal(tone, 440);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.art,
        {
          opacity: progress,
          transform: [
            { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) },
          ],
        },
      ]}
    >
      <Svg aria-hidden width="100%" height="100%" viewBox="0 0 240 142" preserveAspectRatio="none">
        <Path d="M0 146Q58 104 116 110C202 118 177 24 245 19V146Z" fill={tone} opacity={0.065} />
        {Array.from({ length: 10 }, (_, i) => (
          <Path
            key={i}
            d="M0 146Q58 104 116 110C202 118 177 24 245 19"
            transform={`translate(0,${i * 5})`}
            fill="none"
            stroke={tone}
            strokeWidth={0.9}
            opacity={0.25}
          />
        ))}
      </Svg>
    </Animated.View>
  );
}
const styles = StyleSheet.create({
  art: { position: 'absolute', right: 0, bottom: 0, width: '64%', height: 140 },
});
