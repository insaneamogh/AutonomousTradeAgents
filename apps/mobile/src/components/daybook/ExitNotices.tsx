import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { request } from '@/lib/api';
import { useIsDemoSession } from '@/lib/demoSession';
import { useAuthStore } from '@/stores/authStore';
import { HeroSub, Tile, TileLabel } from '../bento';
import { formatMoney } from '../home/format';
import { type, useInk } from './style';

interface Exit {
  id: string;
  symbol: string;
  closedAt: string;
  signal: string;
  exit: string;
  pnl: number;
}

export function ExitNotices() {
  const user = useAuthStore((s) => s.user?.userId);
  const demo = useIsDemoSession();
  const router = useRouter();
  const ink = useInk();
  const { data } = useQuery({
    queryKey: ['paper-exits', user],
    queryFn: ({ signal }) => request<Exit[]>('/api/v1/notifications/paper-exits', { signal }),
    enabled: !!user && !demo,
    refetchInterval: 60000,
    retry: false,
  });
  if (!user || demo || !data?.length) return null;
  return (
    <Tile className="gap-3">
      <TileLabel>Agent exits · Paper</TileLabel>
      {data.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          className="gap-1 py-2"
          onPress={() => router.push(`/decision/${item.id}`)}
        >
          <Text style={[type.label, { color: ink.textPrimary }]}>
            {item.symbol} · {item.pnl > 0 ? '+' : ''}
            {formatMoney(item.pnl, 'USD', 2)} realized ·{' '}
            {new Date(item.closedAt).toLocaleDateString()}
          </Text>
          <HeroSub>Entry · {item.signal}</HeroSub>
          <HeroSub>Exit · {item.exit} →</HeroSub>
        </Pressable>
      ))}
    </Tile>
  );
}
