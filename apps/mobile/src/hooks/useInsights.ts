/** Regret analytics — ghost P&L summary + veto ledger. */

import { useQuery } from '@tanstack/react-query';
import type { GhostSummaryResponse, VetoExemplarResponse, VetoLedgerResponse } from '@app/shared-types';

import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

export type InsightsMarket = 'US' | 'IN';
export type InsightsCurrency = 'USD' | 'INR';

/** The API now stamps which market (and so which currency) a ledger is in.
 * Optional so older responses still type-check; absent means US / USD. */
export type WithMarket<T> = T & { market?: InsightsMarket; currency?: InsightsCurrency };

export function useGhostSummary(windowDays = 30, market: InsightsMarket = 'US') {
  const userId = useAuthStore((s) => s.user?.userId);
  return useQuery<WithMarket<GhostSummaryResponse>>({
    queryKey: ['ghostSummary', windowDays, market, userId],
    enabled: !!userId,
    queryFn: ({ signal }) =>
      request<WithMarket<GhostSummaryResponse>>(
        `/api/v1/ghost/summary?windowDays=${windowDays}&market=${market}`,
        { signal },
      ),
    staleTime: 60_000,
    retry: false,
  });
}

export function useVetoLedger(windowDays = 30, market: InsightsMarket = 'US') {
  const userId = useAuthStore((s) => s.user?.userId);
  return useQuery<WithMarket<VetoLedgerResponse>>({
    refetchInterval: 60000,
    queryKey: ['vetoLedger', windowDays, market, userId],
    enabled: !!userId,
    queryFn: ({ signal }) =>
      request<WithMarket<VetoLedgerResponse>>(
        `/api/v1/risk/vetoes?windowDays=${windowDays}&market=${market}`,
        { signal },
      ),
    staleTime: 60_000,
    retry: false,
  });
}

/** The story trade for one rule (docs/IMPL_REFUSAL_LEDGER.md §2.2) — the
 * single most extreme finalized refusal under it. `rule` null disables the
 * query, for "no row selected". */
export function useVetoExemplar(rule: string | null, market: InsightsMarket = 'US', windowDays = 30) {
  const userId = useAuthStore((s) => s.user?.userId);
  return useQuery<VetoExemplarResponse>({
    queryKey: ['vetoExemplar', rule, market, windowDays, userId],
    refetchInterval: 60_000,
    enabled: rule != null && !!userId,
    queryFn: ({ signal }) =>
      request<VetoExemplarResponse>(
        `/api/v1/risk/vetoes/${encodeURIComponent(rule ?? '')}/exemplar?market=${market}&windowDays=${windowDays}`,
        { signal },
      ),
    staleTime: 60_000,
    retry: false,
  });
}
