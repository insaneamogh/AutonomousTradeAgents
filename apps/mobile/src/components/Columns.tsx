import type { ReactNode } from 'react';
import { View } from 'react-native';

import { useIsWide } from '@/lib/layout';

/**
 * Primary content beside its evidence on wide screens (the decision gets the
 * wider column); stacked, primary first, below the breakpoint.
 */
export function Columns({
  primary,
  evidence,
  gap = 16,
  evidenceFirstWhenStacked = false,
}: {
  primary: ReactNode;
  evidence: ReactNode;
  gap?: number;
  /** On a narrow screen, show the evidence above the primary content. */
  evidenceFirstWhenStacked?: boolean;
}) {
  const wide = useIsWide();
  return (
    <View style={{ flexDirection: wide ? 'row' : evidenceFirstWhenStacked ? 'column-reverse' : 'column', alignItems: 'flex-start', gap: wide ? 24 : gap }}>
      <View style={{ flex: wide ? 3 : undefined, alignSelf: 'stretch', minWidth: 0, gap }}>{primary}</View>
      <View style={{ flex: wide ? 2 : undefined, alignSelf: 'stretch', minWidth: 0, gap }}>{evidence}</View>
    </View>
  );
}
