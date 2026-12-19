import { snapshotAt } from './progress';
import { useState } from 'react';
import { StyleSheet, Animated, Pressable, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Path, Circle } from 'react-native-svg';
import { useQuery } from '@tanstack/react-query';
import type { AccountHistoryResponse } from '@app/shared-types';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { useBrokerConnections } from '@/hooks/useBrokerConnections';
import { useAccount } from '@/hooks/useAccount';
import { type, useInk, useIsDark, useReveal } from './style';
import { formatMoney } from '../home/format';

export function EquityChart() {
  const ink = useInk();
  const dark = useIsDark();
  const user = useAuthStore((s) => s.user?.userId);
  const connections = useBrokerConnections();
  const active = connections.data?.filter(
    (c) => c.status === 'active' && ['alpaca', 'zerodha'].includes(c.broker),
  );
  const [selected, choose] = useState('');
  const conn =
    active?.find((c) => c.broker === selected) ??
    active?.find((c) => c.broker === 'alpaca') ??
    active?.[0];
  const broker = conn?.broker === 'zerodha' ? 'zerodha' : 'alpaca';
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
    retry: false,
  });
  const pts = history.data?.points ?? [];
  const reveal = useReveal(broker + '-' + days + '-' + pts.length, 520);
  const first = pts[0],
    last = pts[pts.length - 1];
  const start = Date.parse(first?.capturedAt ?? '');
  const span = Date.parse(last?.capturedAt ?? '') - start;
  const [width, measure] = useState(0);
  const [stamp, inspect] = useState<string | undefined>();
  const point = pts.find((p) => p.capturedAt === stamp);
  const scrub = (x: number) => {
    if (!width || span <= 0) return;
    inspect(snapshotAt(pts, ((x / width) * 360 - 5) / 349)?.capturedAt);
  };
  const px = point ? 5 + (349 * (Date.parse(point.capturedAt) - start)) / span : 354;
  const prices = pts.map((p) => p.equity);
  const low = Math.min(...prices),
    high = Math.max(...prices);
  const y = (v: number) => (high === low ? 73 : 136 - (124 * (v - low)) / (high - low));
  const path = pts
    .map(
      (p, i) =>
        (i ? 'L' : 'M') +
        (5 + (349 * (Date.parse(p.capturedAt) - start)) / span) +
        ' ' +
        y(p.equity),
    )
    .join(' ');
  const time = (s: string) =>
    new Date(s).toLocaleString(
      undefined,
      days === 1 ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' },
    );
  const color = dark ? '#93AFFF' : '#385FF3';
  return (
    <View style={styles.block}>
      <View style={styles.tabs}>
        {active?.map((c) => (
          <Pressable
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
              {c.broker} · {c.isPaper ? 'Paper' : 'Live'}
            </Text>
          </Pressable>
        ))}
      </View>
      {connections.isError || account.isError ? (
        <Pressable
          onPress={() => {
            void account.refetch();
            void connections.refetch();
          }}
        >
          <Text style={[type.body, { color: ink.rose }]}>Account unavailable · Retry</Text>
        </Pressable>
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
            <Pressable accessibilityRole="button" onPress={() => inspect(undefined)}>
              <Text style={[type.label, { color: ink.accentPrimary }]}>
                {new Date(point.capturedAt).toLocaleString()} ·{' '}
                {formatMoney(point.equity - first.equity, a.currency, 2)} since start · Reset
              </Text>
            </Pressable>
          ) : (
            <Text style={[type.label, { color: a.todayPnl < 0 ? ink.rose : ink.accentPrimary }]}>
              {a.todayPnl > 0 ? '+' : ''}
              {formatMoney(a.todayPnl, a.currency, 2)} P&L today
              {a.capturedAt ? ' · ' + new Date(a.capturedAt).toLocaleString() : ''}
            </Text>
          )}
          {first && last && span > 0 ? (
            <Animated.View
              accessible
              accessibilityLabel={
                'Equity from ' +
                formatMoney(first.equity, a.currency, 2) +
                ' to ' +
                formatMoney(last.equity, a.currency, 2)
              }
              style={{
                opacity: reveal,
                transform: [
                  { scaleY: reveal.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
                ],
              }}
            >
              <View
                onLayout={(e) => measure(e.nativeEvent.layout.width)}
                onStartShouldSetResponder={() => true}
                onResponderGrant={(e) => scrub(e.nativeEvent.locationX)}
                onResponderMove={(e) => scrub(e.nativeEvent.locationX)}
                onResponderTerminationRequest={() => true}
                onPointerMove={(e) => {
                  if (e.nativeEvent.pointerType === 'mouse') scrub(e.nativeEvent.offsetX);
                }}
              >
                <View pointerEvents="none">
                  <Svg width="100%" height={148} viewBox="0 0 360 148" preserveAspectRatio="none">
                    <Defs>
                      <LinearGradient id="equityFill" x1="0" y1="0" x2="0" y2="1">
                        <Stop offset="0" stopColor={color} stopOpacity=".34" />
                        <Stop offset="1" stopColor={color} stopOpacity=".01" />
                      </LinearGradient>
                    </Defs>
                    <Path d="M5 12H354 M5 74H354 M5 136H354" stroke={ink.hairline} />
                    <Path d={path + ' L354 148 L5 148 Z'} fill="url(#equityFill)" />
                    <Path
                      d={path}
                      stroke={color}
                      fill="none"
                      strokeWidth={2.4}
                      strokeLinejoin="round"
                    />
                    {point && (
                      <Path
                        d={'M' + px + ' 5V142'}
                        stroke={ink.textSecondary}
                        strokeDasharray="4 4"
                      />
                    )}
                    <Circle
                      cx={px}
                      cy={y(point?.equity ?? last.equity)}
                      r={5}
                      fill={color}
                      stroke={ink.bgCanvas}
                      strokeWidth={2}
                    />
                  </Svg>
                </View>
              </View>
              <View style={type.row}>
                <Text style={[type.label, { color: ink.textSecondary }]}>
                  {time(first.capturedAt)}
                </Text>
                <Text style={[type.label, { color: ink.textSecondary }]}>
                  {time(last.capturedAt)}
                </Text>
              </View>
            </Animated.View>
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
                <Pressable
                  key={delta}
                  accessibilityRole="button"
                  accessibilityLabel={delta < 0 ? 'Previous snapshot' : 'Next snapshot'}
                  style={type.button}
                  onPress={() => {
                    const index = point ? pts.indexOf(point) : pts.length - 1;
                    inspect(pts[Math.max(0, Math.min(index + delta, pts.length - 1))]?.capturedAt);
                  }}
                >
                  <Text style={[type.body, { color: ink.accentPrimary }]}>
                    {delta < 0 ? '‹' : '›'}
                  </Text>
                </Pressable>
              ))}
            {[1, 7, 30].map((d) => (
              <Pressable
                key={d}
                accessibilityRole="button"
                accessibilityState={{ selected: days === d }}
                style={[type.button, { backgroundColor: days === d ? ink.bgTileInset : undefined }]}
                onPress={() => {
                  inspect(undefined);
                  setDays(d);
                }}
              >
                <Text
                  style={[
                    type.label,
                    { color: days === d ? ink.accentPrimary : ink.textSecondary },
                  ]}
                >
                  {d === 1 ? '1D' : d === 7 ? '1W' : '1M'}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8 },
  tabs: { flexDirection: 'row', gap: 12 },
  tab: { minHeight: 44, justifyContent: 'center' },
  tabLabel: { textTransform: 'capitalize' },
  balance: { fontSize: 30 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
});
