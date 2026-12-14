/**
 * Approval hooks — pending list + decision mutation.
 *
 * Keep the proposal visible until the server records a decision. A rejected
 * risk re-check leaves the proposal pending and refreshes the queue.
 *
 * The positions invalidation matters more than it looks: an approval can
 * create a brand-new open position, and useOpenPositions (usePositions.ts)
 * has a 15s staleTime + 30s poll. Without this, a user who approves then
 * immediately checks Positions gets served the pre-approval cached list —
 * "approved it but can't see it in positions" — even though the backend
 * already has the row (confirmed live: GET /api/v1/positions returns the
 * new decision right after approval). This was a missing cache
 * invalidation, not a backend lag.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApprovalProposalDto,
  DecisionRequest,
  DecisionResponse,
  ExitMode,
} from '@app/shared-types';

import { request } from '@/lib/api';
import { QK } from '@/lib/queryClient';
import { invalidateDecisionFeeds } from '@/hooks/useDecisions';
import { useAuthStore } from '@/stores/authStore';

function usePendingKey() {
  const userId = useAuthStore((s) => s.user?.userId);
  return [...QK.pendingApprovals, userId] as const;
}

export function usePendingApprovals() {
  const pendingKey = usePendingKey();
  return useQuery<ApprovalProposalDto[]>({
    queryKey: pendingKey,
    enabled: !!pendingKey[2],
    queryFn: ({ signal }) =>
      request<ApprovalProposalDto[]>('/api/v1/approvals/pending', { signal }),
    staleTime: 10_000, refetchInterval: 30000,
  });
}

interface DecideArgs {
  proposalId: string;
  outcome: DecisionRequest['outcome'];
  /** Close delegation. Only meaningful on approvals; defaults to 'agent'. */
  exitMode?: ExitMode;
  note?: string;
}

export function useDecideApproval() {
  const qc = useQueryClient();
  const pendingKey = usePendingKey();
  return useMutation<DecisionResponse, Error, DecideArgs>({
    mutationFn: ({ proposalId, outcome, exitMode, note }) =>
      request<DecisionResponse>(`/api/v1/approvals/${proposalId}/decision`, {
        method: 'POST',
        body: { outcome, exitMode, note } satisfies DecisionRequest,
      }),
    onSuccess: (result, { proposalId }) => {
      if (result.riskBlocked) return;
      qc.setQueryData<ApprovalProposalDto[]>(pendingKey, (old) =>
        old?.filter((proposal) => proposal.id !== proposalId),
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: QK.pendingApprovals });
      void qc.invalidateQueries({ queryKey: QK.account });
      invalidateDecisionFeeds(qc);
      // Raw literal, not a shared const: matches usePositions.ts's
      // POSITIONS_KEY = ['positions'] by prefix (invalidateQueries isn't
      // exact-match by default), same idiom already used for ['activity']
      // above against useActivity.ts's QK.activity(limit) key.
      void qc.invalidateQueries({ queryKey: ['positions'] });
    },
  });
}
