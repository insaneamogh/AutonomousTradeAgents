import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { AccountHistoryResponse } from '@app/shared-types';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { useBrokerConnections } from '@/hooks/useBrokerConnections';
import { useAccount } from '@/hooks/useAccount';
import { ACCOUNT_BROKERS, isAccountBroker } from '@/lib/accountBrokers';
import { type, useInk } from './style';
import { ChartLine } from './ChartLine';
import { SlidingSegmentedControl } from './MotionPrimitives';
import { formatMoney } from '../home/format';
import { PressScale } from '@app/ui/press';

export function EquityChart() {
  const ink = useInk();

  const user = useAuthStore((s) => s.user?.userId);
  const connections = useBrokerConnections();
  const active = connections.data?.filter(
    (c) => c.status === 'active' && isAccountBroker(c.broker),
  );
  const [selected, choose] = useState('');
  const conn =
    active?.find((c) => c.broker === selected) ??
    active?.find((c) => c.broker === 'alpaca') ??
    active?.[0];
  const broker = isAccountBroker(conn?.broker) ? conn.broker : 'alpaca';
  const [days, setDays] = useState(1);
  const account = useAccount(broker);
  const a = account.data;
  const history = useQuery({
    queryKey: ['account', 'history', user, conn?.id, broker, days],
    queryFn: ({ signal }) =>
      request<AccountHistoryResponse>(
        '/api/v1/account/history?broker=' + broker + '&windowDays=' + days,
        { signal },
      ),
    enabled: !!conn && !conn.needsReconnect && !a?.snapshotPending && a?.status === 'connected',
    staleTime: 60000,
    refetchInterval: 60000,
    placeholderData: (previous, query) =>
      query?.queryKey[3] === conn?.id ? previous : undefined,
    retry: false,
  });
  const pts = history.data?.points ?? [];
  // While a new range loads, the previous one stays on screen (dimmed).
  const stale = history.isPlaceholderData;
  const first = pts[0],
    last = pts[pts.length - 1];
  const start = Date.parse(first?.capturedAt ?? '');
  const span = Date.parse(last?.capturedAt ?? '') - start;
  const [stamp, inspect] = useState<string | undefined>();
  const point = pts.find((p) => p.capturedAt === stamp);
  const step = (delta: number) => {
    const at = point ? pts.indexOf(point) : pts.length - 1;
    inspect(pts[Math.max(0, Math.min(at + delta, pts.length - 1))]?.capturedAt);
  };
  const time = (s: string) =>
    new Date(s).toLocaleString(
      undefined,
      days === 1 ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' },
    );
  return (
    <View style={styles.block}>
      <View style={styles.tabs}>
        {active?.map((c) => (
          <PressScale
            accessibilityRole="button"
            key={c.id}
            style={styles.tab}
            onPress={() => {
              inspect(undefined);
              choose(c.broker);
            }}
          >
            <Text
              style={[
                type.label,
                styles.tabLabel,
                { color: c === conn ? ink.accentPrimary : ink.textSecondary },
              ]}
            >
              {isAccountBroker(c.broker) ? ACCOUNT_BROKERS[c.broker] : c.broker} · {c.isPaper ? 'Paper' : 'Live'}
            </Text>
          </PressScale>
        ))}
      </View>
      {connections.isError || account.isError ? (
        <PressScale
          onPress={() => {
            void account.refetch();
            void connections.refetch();
          }}
        >
          <Text style={[type.body, { color: ink.rose }]}>Account unavailable · Retry</Text>
        </PressScale>
      ) : connections.isLoading ||
        account.isLoading ||
        !conn ||
        conn.needsReconnect ||
        !a ||
        a.status === 'disconnected' ||
        a.snapshotPending ? (
        <Text style={[type.body, { color: ink.textSecondary }]}>
          {connections.isLoading || account.isLoading
            ? 'Loading account…'
            : conn?.needsReconnect
              ? 'Reconnect your broker in Settings.'
              : !conn || a?.status === 'disconnected'
                ? 'Connect a broker in Settings to see your balance.'
                : 'Waiting for the first broker sync.'}
        </Text>
      ) : (
        <>
          <Text style={[type.label, {color:ink.textSecondary}]}>Account equity · {a.isPaper ? 'Paper' : 'Live'} · cash and holdings</Text>
          <Text style={[type.number, styles.balance, { color: ink.textPrimary }]}>
            {formatMoney(point?.equity ?? a.equity, a.currency, 2)}
          </Text>
          {point && first ? (
            <PressScale accessibilityRole="button" onPress={() => inspect(undefined)}>
              <Text style={[type.label, { color: ink.accentPrimary }]}>
                {formatMoney(point.equity - first.equity, a.currency, 2)} since start · Reset
              </Text>
            </PressScale>
          ) : (
            <Text style={[type.label, { color: a.todayPnl < 0 ? ink.rose : ink.accentPrimary }]}>
              {a.todayPnl > 0 ? '+' : ''}
              {formatMoney(a.todayPnl, a.currency, 2)} P&L today
              {a.capturedAt ? ' · ' + new Date(a.capturedAt).toLocaleString() : ''}
            </Text>
          )}
          {first && last && span > 0 ? (
            <View style={stale ? styles.stale : undefined}>
              <ChartLine
                points={pts}
                selected={point}
                currency={a.currency ?? 'USD'}
                timeLabel={time}
                onSelect={inspect}
                onStep={step}
              />
              <View style={type.row}>
                <Text style={[type.label, { color: ink.textSecondary }]}>
                  {time(first.capturedAt)}
                </Text>
                <Text style={[type.label, { color: ink.textSecondary }]}>
                  {time(last.capturedAt)}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={[type.label, { color: ink.textSecondary }]}>
              {history.isError
                ? 'History unavailable'
                : history.isLoading
                  ? 'Loading history…'
                  : 'Waiting for more snapshots in this range.'}
            </Text>
          )}
          <View style={styles.legend}>
            {pts.length > 1 &&
              [-1, 1].map((delta) => (
                <PressScale
                  key={delta}
                  accessibilityRole="button"
                  accessibilityLabel={delta < 0 ? 'Previous snapshot' : 'Next snapshot'}
                  style={type.button}
                  onPress={() => step(delta)}
                >
                  <Text style={[type.body, { color: ink.accentPrimary }]}>
                    {delta < 0 ? '‹' : '›'}
                  </Text>
                </PressScale>
              ))}
          </View>
          <SlidingSegmentedControl
            testIDPrefix="range"
            value={String(days)}
            options={[
              { value: '1', label: '1D' },
              { value: '7', label: '1W' },
              { value: '30', label: '1M' },
            ]}
            onChange={(d) => {
              inspect(undefined);
              setDays(Number(d));
            }}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8 },
  stale: { opacity: 0.55 },
  tabs: { flexDirection: 'row', gap: 12 },
  tab: { minHeight: 44, justifyContent: 'center' },
  tabLabel: { textTransform: 'capitalize' },
  balance: { fontSize: 30 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
});
