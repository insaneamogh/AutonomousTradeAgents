/** GET /api/v1/agent/desk: the autonomous desk's state and its latest run. */
import { useQuery } from '@tanstack/react-query';

import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

export interface DeskPick {
  symbol: string;
  kind: string;
  direction?: 'long' | 'short';
  form: 'shares' | 'call' | 'put';
  hold: string;
  conviction: number;
  reason: string;
}

export interface DeskRun {
  at: string;
  scanned?: number;
  found?: number;
  offered?: number;
  market?: { state: 'rising' | 'choppy' | 'falling' };
  market_view?: string;
  problem: string | null;
  /** The day's latest move of idle cash into or out of SPY. */
  cashFund?: { side: 'BUY' | 'SELL'; qty: number; price: number } | null;
  picks: DeskPick[];
  exits: { symbol: string; by: 'rule' | 'agent'; reason: string }[];
  passed: { symbol: string; reason: string }[];
}

export interface DeskStatus {
  enabled: boolean;
  everyMinutes: number;
  nextAt: string | null;
  latest: DeskRun | null;
}

export function useDesk() {
  const userId = useAuthStore((s) => s.user?.userId ?? null);
  return useQuery({
    queryKey: ['agent', 'desk', userId ?? 'anon'],
    queryFn: () => request<DeskStatus>('/api/v1/agent/desk'),
    enabled: Boolean(userId),
    refetchInterval: 60_000,
    retry: false,
  });
}
