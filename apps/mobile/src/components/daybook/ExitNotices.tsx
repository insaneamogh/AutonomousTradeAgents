import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ArrowUpRight, Bell, ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

import { request } from '@/lib/api';
import { decisionText } from '@/lib/decisionText';
import { useIsDemoSession } from '@/lib/demoSession';
import { signedMoney } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';

import { CompanyLogo } from './CompanyLogo';
import { PressScale } from './MotionPrimitives';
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
    <View style={styles.wrap}>
      <View style={styles.header}>
        <Text style={[styles.eyebrow, { color: ink.textTertiary }]}>RECENT EXITS · PAPER</Text>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel="Manage exit alerts"
          haptic="light"
          style={styles.alerts}
          onPress={() => router.push('/settings/notifications')}
        >
          <Bell size={14} color={ink.accentText} />
          <Text style={[styles.alertsText, { color: ink.accentText }]}>Alerts</Text>
        </PressScale>
      </View>

      {data.map((item, idx) => {
        const expanded = open === item.id;
        const Icon = expanded ? ChevronUp : ChevronDown;
        const closedDate = item.closedAt ? new Date(item.closedAt) : null;
        const validDate = closedDate && !Number.isNaN(closedDate.getTime()) ? closedDate : null;
        return (
          <View
            key={item.id}
            style={
              idx > 0
                ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ink.hairline }
                : undefined
            }
          >
            <PressScale
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              haptic="selection"
              scaleTo={0.985}
              onPress={() => show(expanded ? '' : item.id)}
              style={styles.exitRow}
            >
              <CompanyLogo symbol={item.symbol} size={36} />
              <View style={styles.identity}>
                <Text style={[styles.symbol, { color: ink.textPrimary }]}>{item.symbol}</Text>
                <Text style={[styles.exitKind, { color: ink.textSecondary }]} numberOfLines={1}>
                  {item.exit}
                </Text>
              </View>
              <View style={styles.amount}>
                <Text
                  style={[
                    styles.value,
                    { color: item.pnl < 0 ? ink.rose : item.pnl > 0 ? ink.mint : ink.textPrimary },
                  ]}
                >
                  {signedMoney(item.pnl, 'USD', 2)}
                </Text>
                <Text style={[styles.date, { color: ink.textTertiary }]}>
                  {validDate
                    ? validDate.toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })
                    : '—'}
                </Text>
              </View>
              <Icon size={16} color={ink.textTertiary} />
            </PressScale>

            {expanded ? (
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
                <Text style={[styles.detailLabel, { color: ink.textTertiary }]}>ENTRY SIGNAL</Text>
                <Text style={[type.body, { color: ink.textPrimary }]}>
                  {decisionText(item.signal)}
                </Text>
                <Text style={[styles.detailDate, { color: ink.textSecondary }]}>
                  {validDate ? `Closed ${validDate.toLocaleString()}` : 'Closed'}
                </Text>
                <PressScale
                  accessibilityRole="button"
                  haptic="light"
                  containerStyle={styles.linkWrap}
                  style={styles.link}
                  onPress={() => {
                    if (item.id) router.push(`/decision/${item.id}`);
                  }}
                >
                  <Text style={[styles.linkText, { color: ink.accentText }]}>Full decision</Text>
                  <ArrowUpRight size={15} color={ink.accentText} />
                </PressScale>
              </Animated.View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 36,
  },
  eyebrow: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.7,
  },
  alerts: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  alertsText: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  exitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 10,
  },
  identity: { flex: 1, minWidth: 0, gap: 2 },
  symbol: {
    fontFamily: 'Figtree',
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  exitKind: {
    fontFamily: 'Figtree',
    fontSize: 13,
    lineHeight: 18,
  },
  amount: { alignItems: 'flex-end', gap: 2 },
  value: {
    fontFamily: 'Figtree',
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.3,
  },
  date: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  details: {
    gap: 6,
    padding: 14,
    marginBottom: 12,
    borderRadius: 16,
  },
  detailLabel: {
    fontFamily: 'Figtree',
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  detailDate: {
    fontFamily: 'Figtree',
    fontSize: 12,
    lineHeight: 17,
  },
  linkWrap: { alignSelf: 'flex-start' },
  link: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 2,
  },
  linkText: {
    fontFamily: 'Figtree',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
});
