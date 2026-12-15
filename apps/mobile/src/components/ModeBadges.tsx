import { View } from 'react-native';

import { DirectionPill } from '@/components/bento';
import { useAccount } from '@/hooks/useAccount';
import { useTradingMode } from '@/hooks/useTradingMode';
import { useRegime } from '@/lib/regime';

const REGIME_TONE = { bull: 'mint', bear: 'rose', neutral: 'muted' } as const;

/**
 * What kind of money is moving, and the market read, on one line: the broker
 * account (paper or live), the platform-wide LIVE TRADING ON switch (so no
 * screen can hide it) and the council's market regime.
 */
export function ModeBadges() {
  const account = useAccount();
  const mode = useTradingMode();
  const { regime, label, loading } = useRegime();
  const connected = account.data?.status === 'connected' ? account.data : null;

  return (
    <View className="flex-row flex-wrap items-center gap-1.5">
      {loading ? null : <DirectionPill label={`◆ ${label}`} tone={REGIME_TONE[regime]} />}
      {connected ? (
        <DirectionPill label={`${connected.brokerName} · ${connected.isPaper ? 'PAPER' : 'LIVE'}`} tone="muted" />
      ) : null}
      {mode.data?.mode === 'live' ? <DirectionPill label="LIVE TRADING ON" tone="rose" /> : null}
    </View>
  );
}
