import { useQuery } from '@tanstack/react-query';
import { useWindowDimensions, View } from 'react-native';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { OperationsHealth } from './OperationsHealth';
import { OperationsFunnel, OperationsPaper } from './OperationsResults';
import { OperationsSafety } from './OperationsSafety';
import { Action, Line, type Report } from './OperationsShared';
import { OperationsSpend } from './OperationsSpend';

const STALE_MS = 3 * 60_000;

export function OperationsConsole() {
  const id = useAuthStore((s) => s.user?.userId);
  const wide = useWindowDimensions().width >= 900;
  const q = useQuery({
    queryKey: ['admin', 'operations', id],
    queryFn: () => request<Report>('/api/v1/admin/operations'),
    enabled: !!id,
    retry: false,
    refetchInterval: 60_000,
    gcTime: 0,
  });
  const d = q.data;
  if (!d && q.isError)
    return (
      <View style={{ gap: 8 }}>
        <Line strong>Operations unavailable. Check admin access and the database.</Line>
        <Action text="Retry" onPress={() => void q.refetch()} />
      </View>
    );
  if (!d) return <Line>Reading operations…</Line>;
  const stale = q.isError || Date.now() - q.dataUpdatedAt > STALE_MS;
  const refresh = () => void q.refetch();
  const left = [<OperationsHealth key="h" d={d} />, <OperationsSafety key="s" d={d} refresh={refresh} />];
  const right = [<OperationsPaper key="p" d={d} />, <OperationsFunnel key="f" d={d} />, <OperationsSpend key="c" d={d} />];
  return (
    <View style={{ gap: 12 }}>
      <Line strong>
        {stale ? 'Stale: ' : ''}Data as of {new Date(d.asOf).toLocaleTimeString()}
        {q.isError ? ' · the latest refresh failed' : ''}
      </Line>
      {Object.keys(d.errors).length > 0 && <Line>Unreadable panels: {Object.keys(d.errors).join(', ')}</Line>}
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 12, width: '100%' }}>{left}</View>
        <View style={{ flex: 1, gap: 12, width: '100%' }}>{right}</View>
      </View>
      <Action text={q.isFetching ? 'Refreshing…' : 'Refresh'} disabled={q.isFetching} onPress={refresh} />
    </View>
  );
}
