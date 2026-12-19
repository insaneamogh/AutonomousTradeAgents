import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { request } from '@/lib/api';
import { strategyLabel } from '@/lib/decisionText';
import { signedMoney, currencyOf } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { Tile, TileLabel, BentoQuiet } from '@/components/bento';
import { CompanyLogo } from './CompanyLogo';

interface Grade {
  id: string;
  symbol: string;
  at: string;
  grade: string;
  pnl: number | null;
}
interface Call {
  model: string;
  at: string;
  id: string | null;
  symbol: string | null;
  action: string | null;
  qty: number | null;
  price: number | null;
  rule: string | null;
  closed: string | null;
  pnl: number | null;
}
interface Summary {
  scanned: number;
  cleared: number;
  blocked: number;
  filled: number;
  models: {
    model: string;
    calls: number;
    cost: number;
    inputs: number;
    outputs: number;
    latest: string;
  }[];
  calls: Call[];
  grades: Grade[];
  exits: { reason: string | null; trades: number; wins: number; pnl: number }[];
}
const primary = 'font-sans text-[16px] font-semibold text-text-primary dark:text-text-primary-dark';
const detail =
  'font-sans text-[14px] leading-[21px] text-text-secondary dark:text-text-secondary-dark';
const stamp = (v: string) =>
  new Date(v).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
export function AgentActivity({ reviews = false }: { reviews?: boolean }) {
  const user = useAuthStore((s) => (s.status === 'authenticated' ? s.user?.userId : null));
  const router = useRouter();
  const { data, isError, refetch } = useQuery({
    queryKey: ['agent-activity', user],
    enabled: !!user,
    queryFn: ({ signal }) => request<Summary>('/api/v1/decisions/agent-activity', { signal }),
    staleTime: 15000,
    refetchInterval: 60000,
  });
  if (!data)
    return isError ? (
      <BentoQuiet label="Activity unavailable · Retry" onPress={() => void refetch()} />
    ) : (
      <Text className={detail}>Loading your history…</Text>
    );
  if (reviews)
    return (
      <Tile className="gap-3">
        <TileLabel>Recent grades · last 180 days</TileLabel>
        {!data.grades.length && (
          <Text className={detail}>Grade a closed trade in Review to start your history.</Text>
        )}
        {data.grades.map((g) => (
          <Pressable
            key={g.id}
            accessibilityRole="button"
            onPress={() => router.push(`/decision/${g.id}`)}
            className="flex-row items-center gap-3 py-2"
          >
            <CompanyLogo size={34} symbol={g.symbol} />
            <View className="flex-1">
              <Text className={primary}>
                {g.symbol} ·{' '}
                {g.grade === 'good' ? 'Good call' : g.grade === 'bad' ? 'Bad call' : 'Skipped'}
              </Text>
              <Text className={detail}>Reviewed {stamp(g.at)}</Text>
            </View>
            <Text className={primary}>
              {g.pnl == null ? 'Unpriced' : signedMoney(g.pnl, currencyOf(g.symbol), 2)} ↗
            </Text>
          </Pressable>
        ))}
      </Tile>
    );
  const stages = [
    ['Strategy scanner', data.scanned, 'decisions evaluated against market rules'],
    ['Risk checks', data.blocked, 'named blocks · ' + data.cleared + ' cleared risk'],
    ['Execution', data.filled, 'decisions with at least one fill'],
  ] as const;
  return (
    <>
      <Tile className="gap-4">
        <TileLabel>Agent activity · decisions from the last 30 days</TileLabel>
        {stages.map(([role, count, label], i) => (
          <View key={role} className="flex-row items-center gap-3">
            <View
              className="w-[5px] h-9 rounded-full"
              style={{
                backgroundColor: ['#8872E5', '#D58B35', '#448DC5'][i],
              }}
            />
            <View className="flex-1">
              <Text className={primary}>{role}</Text>
              <Text className={detail}>{label}</Text>
            </View>
            <Text className={primary}>{count.toLocaleString()}</Text>
          </View>
        ))}
        <Text className={detail}>
          These steps use rules. The model can flag event risk before an order. A model check alone
          never places a trade.
        </Text>
        <BentoQuiet label="View fills in Ledger" onPress={() => router.push('/approvals')} />
      </Tile>
      <Tile className="gap-3">
        <TileLabel>Alpaca paper exits · last 30 days</TileLabel>
        <Text className={primary}>
          Realized P&amp;L ·{' '}
          {signedMoney(
            data.exits.reduce((sum, x) => sum + Number(x.pnl), 0),
            'USD',
            2,
          )}
        </Text>
        {data.exits.length === 0 && (
          <Text className={detail}>No recorded closes with a paper fill.</Text>
        )}
        {data.exits.map((x) => (
          <View key={x.reason ?? 'unknown'} className="gap-1">
            <Text className={primary}>
              {x.reason === 'bracket_stop'
                ? 'Stop loss'
                : x.reason === 'bracket_target'
                  ? 'Profit target'
                  : x.reason === 'user_manual'
                    ? 'Manual close'
                    : strategyLabel(x.reason) || 'Other exit'}{' '}
              · {signedMoney(x.pnl, 'USD', 2)}
            </Text>
            <Text className={detail}>
              {x.wins} profitable out of {x.trades} closed
            </Text>
          </View>
        ))}
        <BentoQuiet label="See portfolio" onPress={() => router.push('/positions')} />
      </Tile>
      <Tile className="gap-3">
        <TileLabel>Model usage · last 30 days</TileLabel>
        {!data.models.length && (
          <Text className={detail}>No model calls recorded for this account.</Text>
        )}
        {data.models.map((x) => (
          <View key={x.model} className="gap-1">
            <Text className={primary}>{x.model}</Text>
            <Text className={primary}>
              {x.calls} logged · ${Number(x.cost).toFixed(6)} estimated
            </Text>
            <Text className={detail}>
              {x.inputs.toLocaleString()} input · {x.outputs.toLocaleString()} output tokens · Last{' '}
              {stamp(x.latest)}
            </Text>
          </View>
        ))}
        <Text className={detail}>
          Estimates use logged tokens. Free allowances, credits and other apps can change the
          provider bill.
        </Text>
      </Tile>
      <Tile className="gap-3">
        <TileLabel>Recent model checks</TileLabel>
        {data.calls.filter((c) => c.id).length === 0 && (
          <Text className={detail}>No decisions linked to the latest calls.</Text>
        )}
        {data.calls.map((c, i) =>
          c.id && c.symbol ? (
            <Pressable
              key={c.id + i}
              accessibilityRole="button"
              onPress={() => router.push(`/decision/${c.id}`)}
              className="gap-1 py-2 border-b border-hairline dark:border-hairline-dark"
            >
              <Text className={primary}>
                {c.symbol} · {c.action} ·{' '}
                {c.qty
                  ? c.qty + ' filled' + (c.price ? ' @ ' + c.price : '')
                  : c.rule
                    ? strategyLabel(c.rule)
                    : 'No recorded fill'}{' '}
                ↗
              </Text>
              <Text className={detail}>
                {c.model} · {stamp(c.at)}
                {c.pnl != null ? ' · Closed ' + signedMoney(c.pnl, currencyOf(c.symbol), 2) : ''}
              </Text>
            </Pressable>
          ) : null,
        )}
        {data.calls.some((c) => !c.id) && (
          <Text className={detail}>
            {data.calls.filter((c) => !c.id).length} of the latest {data.calls.length} calls have no
            linked decision.
          </Text>
        )}
      </Tile>
    </>
  );
}
