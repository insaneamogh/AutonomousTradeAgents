import { Platform, useWindowDimensions } from 'react-native';

import { layout } from '@app/ui/tokens';

/** True from the wide breakpoint up: left rail + workspace instead of tabs. Reactive to resize. */
export function isWideWidth(width: number): boolean {
  return width >= layout.wideBreakpoint;
}

export function useIsWide(): boolean {
  const { width } = useWindowDimensions();
  // react-native-web's Dimensions cache has been seen at 0 on a fresh load.
  const measured = width || (Platform.OS === 'web' ? (globalThis.window?.innerWidth ?? 0) : 0);
  return isWideWidth(measured);
}
