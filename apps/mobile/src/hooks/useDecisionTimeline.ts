/** useDecisionTimeline — the trade biography for one decision. */

import { useQuery } from '@tanstack/react-query';
import type { DecisionTimelineResponse } from '@app/shared-types';

import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

export function useDecisionTimeline(decisionId: string | null) {
  const userId = useAuthStore((s) => s.user?.userId);
  return useQuery<DecisionTimelineResponse>({
    queryKey: ['decisionTimeline', decisionId, userId],
    enabled: decisionId != null && !!userId,
    queryFn: ({ signal }) =>
      request<DecisionTimelineResponse>(`/api/v1/decisions/${decisionId}/timeline`, { signal }),
    staleTime: 30_000,
    refetchOnMount: 'always',
    refetchInterval: ({ state }) => {
      const active = state.data?.events.some((event) =>
        (event.kind === 'order_submitted' && ['pending', 'submitted', 'accepted', 'partially_filled'].includes(String(event.data.status))) ||
        (event.kind === 'user_decision' && event.data.response === 'executing'),
      );
      return active ? 5000 : false;
    },
  });
}
