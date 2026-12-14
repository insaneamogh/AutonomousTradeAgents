import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { Landmark } from 'lucide-react-native';

import { MotionReveal } from '@/components/MotionReveal';
import { useAccount } from '@/hooks/useAccount';
import type { BrokerConnection } from '@/hooks/useBrokerConnections';

import { Paper } from './Paper';

export function BrokerSync({ connection, reconnectStartedAt }: {
  connection: BrokerConnection;
  reconnectStartedAt?: number;
}) {
  const broker = connection.broker;
  const supported = broker === 'alpaca' || broker === 'zerodha';
  const expired = connection.needsReconnect || connection.status === 'expired';
  const linked = connection.status === 'active' && !expired;
  const accountQuery = useAccount(broker === 'zerodha' ? 'zerodha' : 'alpaca', supported && linked);
  const { data, isError, refetch } = accountQuery;
  const cutoff = reconnectStartedAt ?? Date.parse(connection.createdAt);
  const captured = Date.parse(data?.capturedAt ?? '');
  const matches = data?.connectionId ? data.connectionId === connection.id : data?.isPaper === connection.isPaper;
  const snapshot = linked && !isError && data?.status === 'connected' && !data.snapshotPending &&
    matches && data.currency === connection.currency && Number.isFinite(captured) && captured >= cutoff
    ? data
    : undefined;

  useEffect(() => {
    if (supported && linked && reconnectStartedAt) void refetch();
  }, [supported, linked, reconnectStartedAt, connection.tokenExpiresAt, refetch]);

  if (!supported || connection.status === 'revoked') return null;
  const brokerName = broker === 'zerodha' ? 'Zerodha' : 'Alpaca';
  const syncStatus = expired ? 'Session expired' : snapshot ? 'Synced' : isError ? 'Sync unavailable' : 'Awaiting snapshot';
  const formatBalance = (value: number) => value.toLocaleString(connection.currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency: connection.currency,
  });

  return (
    <View className="gap-2">
      <View className="gap-3 overflow-hidden rounded-[22px] p-4">
        <Paper tone={expired ? 'peach' : 'blue'} />
        <View className="flex-row flex-wrap items-center gap-2">
          <View className="rounded-xl bg-[#ffdb52] p-2">
            <Landmark color="#24221b" size={20} accessibilityElementsHidden />
          </View>
          <View className="flex-1">
            <Text className="text-[15px] font-semibold text-text-primary dark:text-text-primary-dark">{brokerName}</Text>
            <Text className="text-[13px] text-text-secondary dark:text-text-secondary-dark">
              {connection.isPaper ? 'Paper' : 'Live'} · {connection.currency}
            </Text>
          </View>
          <Text className="rounded-full bg-white/70 px-2 py-1 text-[12px] text-slate-900 dark:bg-black/50 dark:text-white">
            {syncStatus}
          </Text>
        </View>
        {snapshot ? (
          <MotionReveal>
            <View className="gap-1" accessibilityLiveRegion="polite">
              <Text className="text-[14px] text-text-secondary dark:text-text-secondary-dark">Account value</Text>
              <Text className="text-[29px] font-semibold text-text-primary dark:text-text-primary-dark" style={{ fontVariant: ['tabular-nums'] }}>
                {formatBalance(snapshot.equity)}
              </Text>
              <Text className="text-[13px] text-text-secondary dark:text-text-secondary-dark">
                Updated {new Date(captured).toLocaleTimeString()}
              </Text>
            </View>
          </MotionReveal>
        ) : (
          <Text className="text-[16px] font-semibold text-text-primary dark:text-text-primary-dark">
            {expired || isError ? 'Balance unavailable' : 'Balance pending'}
          </Text>
        )}
      </View>
      {linked ? (
        <View className="gap-1">
          <Text className="font-serif text-[21px] text-text-primary dark:text-text-primary-dark">Account sync</Text>
          <Text className="text-[14px] text-text-secondary dark:text-text-secondary-dark">✓ Account linked</Text>
          {snapshot ? (
            <MotionReveal>
              <View className="gap-1" accessibilityLiveRegion="polite">
                <Text className="text-[14px] text-text-secondary dark:text-text-secondary-dark">✓ Cash {formatBalance(snapshot.cash)} · Buying power {formatBalance(snapshot.buyingPower)}</Text>
                <Text className="text-[14px] text-text-secondary dark:text-text-secondary-dark">✓ Positions received · {snapshot.openPositions} open</Text>
              </View>
            </MotionReveal>
          ) : (
            <Text className="text-[14px] text-text-secondary dark:text-text-secondary-dark">
              {isError ? 'The latest balance and positions could not be read.' : 'Waiting for verified balances and positions.'}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}
