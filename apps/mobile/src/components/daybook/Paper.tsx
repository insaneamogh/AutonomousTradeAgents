import assetblue from '../../../assets/daybook/blue.jpg';
import assetpeach from '../../../assets/daybook/peach.jpg';
import assetgold from '../../../assets/daybook/gold.jpg';
import assetlilac from '../../../assets/daybook/lilac.jpg';
import assetpink from '../../../assets/daybook/pink.jpg';
import assetcyan from '../../../assets/daybook/cyan.jpg';
import { Image, StyleSheet, View } from 'react-native';
import { useColorScheme } from 'nativewind';

const swatches = {
  blue: [assetblue, '#1D304F'],
  peach: [assetpeach, '#48261E'],
  gold: [assetgold, '#422D1D'],
  lilac: [assetlilac, '#30204C'],
  pink: [assetpink, '#462438'],
  cyan: [assetcyan, '#173542'],
} as const;

export type PaperTone = keyof typeof swatches;

export function Paper({ tone }: { tone: PaperTone }) {
  const dark = useColorScheme().colorScheme === 'dark';
  const [source, base] = swatches[tone];
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: base }]}>
      <Image
        accessible={false}
        source={source}
        resizeMode="stretch"
        style={{ width: '100%', height: '100%', opacity: dark ? 0.13 : 1 }}
      />
    </View>
  );
}
