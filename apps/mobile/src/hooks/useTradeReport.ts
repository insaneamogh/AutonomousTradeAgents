/** GET /api/v1/review/report: every finished trade with its automatic grade. */
import { useQuery } from '@tanstack/react-query';

import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

export type Letter = 'A' | 'B' | 'C' | 'D' | 'F';

export interface GradedTrade {
  decisionId: string;
  symbol: string;
  kind: string;
  closedAt: string;
  pnl: number;
  returnPct: number;
  spyPct: number | null;
  grade: Letter;
  score: number;
  parts: { name: string; points: number; outOf: number }[];
  lesson: string;
}

export interface TradeReport {
  trades: GradedTrade[];
  groups: {
    name: string;
    trades: number;
    wins: number;
    pnl: number;
    score: number;
    grade: Letter;
  }[];
  grade: Letter | null;
  pnl: number;
}

export function useTradeReport() {
  const userId = useAuthStore((s) => s.user?.userId ?? null);
  return useQuery({
    queryKey: ['review', 'report', userId ?? 'anon'],
    queryFn: ({ signal }) => request<TradeReport>('/api/v1/review/report', { signal }),
    enabled: Boolean(userId),
    staleTime: 60_000,
    retry: false,
  });
}
