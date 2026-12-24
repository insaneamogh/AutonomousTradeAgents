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
  /** What became of it. Absent on runs saved before 24 December 2026. */
  outcome?: 'placed' | 'waiting' | 'blocked' | 'expired';
  outcomeReason?: string | null;
}

export interface DeskRun {
  at: string;
  scanned?: number;
  found?: number;
  offered?: number;
  /** Setups left out because the limit on short sales is used up. */
  noShortRoom?: string[];
  /** Setups left out because the broker does not lend the stock for a short sale. */
  cannotShort?: string[];
  market?: { state: 'rising' | 'choppy' | 'falling' };
  market_view?: string;
  problem: string | null;
  /** The day's latest move of idle cash into or out of SPY. */
  cashFund?: { side: 'BUY' | 'SELL'; qty: number; price: number } | null;
  picks: DeskPick[];
  exits: { symbol: string; by: 'rule' | 'agent'; reason: string }[];
  passed: { symbol: string; reason: string }[];
}

interface ScoreGroup {
  setups: number;
  finished: number;
  gainPct: number | null;
  vsSpyPct: number | null;
}

/** Every setup the AI was shown, followed by the same rules whether it took it or not. */
export interface DeskScore {
  since: string;
  at: string;
  taken: ScoreGroup;
  refused: ScoreGroup;
  every: ScoreGroup;
  verdict: { state: 'early' | 'unclear' | 'better' | 'worse'; text: string };
  /** Setups that have not seen a close yet. */
  waiting: number;
  money: { trades: number; pnl: number; spyPnl: number };
}

export interface DeskStatus {
  enabled: boolean;
  everyMinutes: number;
  nextAt: string | null;
  latest: DeskRun | null;
  score?: DeskScore | null;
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
