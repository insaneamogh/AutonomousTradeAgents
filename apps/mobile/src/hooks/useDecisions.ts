/**
 * The browsable decision list — wraps GET /api/v1/decisions.
 *
 * Every council pass writes exactly one decision row, whether or not it
 * ever became a proposal. Before this hook existed, a HOLD from a
 * strategy-fit short-circuit — most council runs on any sweep — had no
 * id reachable from anywhere in the app once the sweep moved past it.
 */

import { type QueryClient, useQuery } from '@tanstack/react-query';
import type { DecisionListResponse } from '@app/shared-types';

import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

export interface DecisionsFilter {
  q?: string;
  symbol?: string;
  action?: 'FILLED' | 'BUY' | 'SELL' | 'HOLD' | 'VETOED';
  limit?: number;
  offset?: number;
}

export const decisionsKey = (userId: string | null | undefined, filter: DecisionsFilter) =>
  ['decisions', 'list', userId ?? 'anon', filter] as const;

/** One decision changes the ledger, timeline, dot totals and recent activity. */
export function invalidateDecisionFeeds(client: QueryClient) {
  for (const key of [
    'portfolio',
    'decisions',
    'decisionTimeline',
    'vetoLedger',
    'ghostSummary',
    'vetoExemplar',
    'activity',
  ]) {
    void client.invalidateQueries({ queryKey: [key] });
  }
}

export function useDecisions(filter: DecisionsFilter = {}) {
  const userId = useAuthStore((s) => s.user?.userId ?? null);
  const { symbol, action, limit = 50, offset = 0 } = filter;
  const q = filter.q?.trim().slice(0, 120);

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (symbol) params.set('symbol', symbol);
  if (action) params.set('action', action);
  params.set('limit', String(limit));
  params.set('offset', String(offset));

  return useQuery({
    queryKey: decisionsKey(userId, { symbol, action, q, limit, offset }),
    queryFn: async ({ signal }) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      const timeout = setTimeout(cancel, 15000);
      signal.addEventListener('abort', cancel);
      try {
        return await request<DecisionListResponse>(`/api/v1/decisions?${params.toString()}`, {
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
      }
    },
    retry: 1,
    enabled: Boolean(userId),
    staleTime: 30_000,
    refetchInterval: 60000,
  });
}
