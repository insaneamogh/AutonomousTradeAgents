import { StyleSheet } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import { ArrowUpRight, Bell, ChevronDown, ChevronUp } from 'lucide-react-native';
import { request } from '@/lib/api';
import { useIsDemoSession } from '@/lib/demoSession';
import { useAuthStore } from '@/stores/authStore';
import { signedMoney } from '@/lib/format';
import { decisionText } from '@/lib/decisionText';
import { Tile, TileLabel } from '../bento';
import { CompanyLogo } from './CompanyLogo';
import { type, useInk, useReveal } from './style';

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
  const [open, show] = useState('');
  const reveal = useReveal(open, 170);
  const { data } = useQuery({
    queryKey: ['paper-exits', user],
    queryFn: ({ signal }) => request<Exit[]>('/api/v1/notifications/paper-exits', { signal }),
    enabled: !!user && !demo,
    refetchInterval: 60000,
    retry: false,
  });
  if (!user || demo || !Array.isArray(data) || !data.length) return null;
  return (
    <Tile className="gap-1 py-2">
      <View style={type.row}>
        <TileLabel>Recent exits · Paper</TileLabel>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Manage exit alerts"
          style={[type.button, styles.alerts]}
          onPress={() => router.push('/settings/notifications')}
        >
          <Bell size={16} color={ink.accentText} />
          <Text style={[type.label, { color: ink.accentText }]}>Alerts</Text>
        </Pressable>
      </View>
      {data.map((item) => {
        const expanded = open === item.id;
        const Icon = expanded ? ChevronUp : ChevronDown;
        const closedDate = item.closedAt ? new Date(item.closedAt) : null;
        const validDate = closedDate && !Number.isNaN(closedDate.getTime()) ? closedDate : null;
        return (
          <View key={item.id} style={[styles.exit, { borderColor: ink.hairline }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => show(expanded ? '' : item.id)}
              style={({ pressed }) => [
                type.row,
                { paddingVertical: 12, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <CompanyLogo symbol={item.symbol} size={36} />
              <View style={styles.identity}>
                <Text style={[type.body, styles.symbol, { color: ink.textPrimary }]}>
                  {item.symbol}
                </Text>
                <Text style={[type.label, { color: ink.textSecondary }]}>{item.exit}</Text>
              </View>
              <View style={styles.amount}>
                <Text
                  style={[
                    type.number,
                    styles.value,
                    { color: item.pnl < 0 ? ink.rose : item.pnl > 0 ? ink.mint : ink.textPrimary },
                  ]}
                >
                  {signedMoney(item.pnl, 'USD', 2)}
                </Text>
                <Text style={[type.label, styles.date, { color: ink.textTertiary }]}>
                  {validDate
                    ? validDate.toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })
                    : '—'}
                </Text>
              </View>
              <Icon size={16} color={ink.textSecondary} />
            </Pressable>
            {expanded && (
              <Animated.View
                style={[
                  styles.details,
                  {
                    backgroundColor: ink.bgTileInset,
                    transform: [
                      {
                        translateY: reveal.interpolate({
                          inputRange: [0, 1],
                          outputRange: [-5, 0],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <TileLabel>Entry signal</TileLabel>
                <Text style={[type.body, { color: ink.textPrimary }]}>
                  {decisionText(item.signal)}
                </Text>
                <Text style={[type.label, { color: ink.textSecondary }]}>
                  {validDate ? `Closed ${validDate.toLocaleString()}` : 'Closed'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  style={[type.button, styles.link]}
                  onPress={() => {
                    if (item.id) router.push(`/decision/${item.id}`);
                  }}
                >
                  <Text style={[type.body, { color: ink.accentText }]}>Full decision</Text>
                  <ArrowUpRight size={16} color={ink.accentText} />
                </Pressable>
              </Animated.View>
            )}
          </View>
        );
      })}
    </Tile>
  );
}

const styles = StyleSheet.create({
  alerts: { paddingHorizontal: 6 },
  exit: { borderTopWidth: 1 },
  identity: { flex: 1, gap: 2 },
  symbol: { fontWeight: '600' },
  amount: { alignItems: 'flex-end', gap: 2 },
  value: { fontSize: 17 },
  date: { fontSize: 12 },
  details: { gap: 4, padding: 14, marginBottom: 12, borderRadius: 15 },
  link: { alignSelf: 'flex-start', paddingHorizontal: 0 },
});
