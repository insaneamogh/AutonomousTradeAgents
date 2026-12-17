import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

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
  const columnGap = wide ? 24 : gap;
  const direction = wide ? 'row' : evidenceFirstWhenStacked ? 'column-reverse' : 'column';
  return (
    <View style={[styles.layout, { flexDirection: direction, gap: columnGap }]}>
      <View style={[styles.primary, wide ? styles.primaryWide : undefined, { gap }]}>
        {primary}
      </View>
      <View style={[styles.evidence, wide ? styles.evidenceWide : undefined, { gap }]}>
        {evidence}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  layout: { alignItems: 'flex-start' },
  primary: { alignSelf: 'stretch', minWidth: 0 },
  primaryWide: { flex: 3 },
  evidence: { alignSelf: 'stretch', minWidth: 0 },
  evidenceWide: { flex: 2 },
});
