import { StyleSheet, View } from 'react-native';
import { useInk } from './style';

export function Paper({ inset = false }: { inset?: boolean }) {
  const ink = useInk();
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: inset ? ink.bgTileInset : ink.bgTile }]}
    />
  );
}
