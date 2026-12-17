import { useQuery } from '@tanstack/react-query';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { OperationsHealth } from './OperationsHealth';
import { OperationsFunnel, OperationsPaper } from './OperationsResults';
import { OperationsSafety } from './OperationsSafety';
import { Action, StyledText, type Report } from './OperationsShared';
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
      <View style={styles.error}>
        <StyledText strong>Operations unavailable. Check admin access and the database.</StyledText>
        <Action text="Retry" onPress={() => void q.refetch()} />
      </View>
    );
  if (!d) return <StyledText>Reading operations…</StyledText>;
  const stale = q.isError || Date.now() - q.dataUpdatedAt > STALE_MS;
  const refresh = () => void q.refetch();
  const left = [
    <OperationsHealth key="h" d={d} />,
    <OperationsSafety key="s" d={d} refresh={refresh} />,
  ];
  const right = [
    <OperationsPaper key="p" d={d} />,
    <OperationsFunnel key="f" d={d} />,
    <OperationsSpend key="c" d={d} />,
  ];
  return (
    <View style={styles.dashboard}>
      <StyledText strong>
        {stale ? 'Stale: ' : ''}Data as of {new Date(d.asOf).toLocaleTimeString()}
        {q.isError ? ' · the latest refresh failed' : ''}
      </StyledText>
      {Object.keys(d.errors).length > 0 && (
        <StyledText>Unreadable panels: {Object.keys(d.errors).join(', ')}</StyledText>
      )}
      <View style={[styles.layout, wide ? styles.layoutWide : styles.layoutNarrow]}>
        <View style={styles.column}>{left}</View>
        <View style={styles.column}>{right}</View>
      </View>
      <Action
        text={q.isFetching ? 'Refreshing…' : 'Refresh'}
        disabled={q.isFetching}
        onPress={refresh}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  error: { gap: 8 },
  dashboard: { gap: 12 },
  layout: { gap: 12, alignItems: 'flex-start' },
  layoutWide: { flexDirection: 'row' },
  layoutNarrow: { flexDirection: 'column' },
  column: { flex: 1, gap: 12, width: '100%' },
});
