/**
 * TanStack Query bindings for /api/v1/review.
 *
 * The queue query is the primary one — the Review screen mounts it and
 * the swipe-deck consumes it. The grade mutation invalidates the queue
 * + the agreement query so the Home strip's stat stays current.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';

export type Grade = 'good' | 'bad' | 'skip';

export interface ReviewQueueItem {
  decisionId: string;
  triggeredAt: string;
  closedAt?: string | null;
  closeReason?: string | null;
  selectorRationale?: string;
  symbol: string;
  side: string;
  qty: number | null;
  fillQty: number | null;
  fillAvgPrice: number | null;
  realizedPnl: number | null;
  selectedStrategy: string | null;
  selectorConfidence: number;
  bullCase: string;
  bearCase: string;
  regime: string | null;
}

export interface ReviewQueueResponse {
  items: ReviewQueueItem[];
  totalInWindow: number;
  gradedInWindow: number;
}

export interface AgreementBucket {
  operatorGrade: Grade;
  reflectionDirection: 'positive' | 'negative' | 'neutral';
  count: number;
}

export interface AgreementResponse {
  windowDays: number;
  totalReviewed: number;
  agreementPct: number;
  buckets: AgreementBucket[];
}

export const reviewQueueKey = (userId: string | null | undefined, windowDays: number) =>
  ['review', 'queue', userId ?? 'anon', windowDays] as const;

export const reviewAgreementKey = (userId: string | null | undefined, windowDays: number) =>
  ['review', 'agreement', userId ?? 'anon', windowDays] as const;

export function useReviewQueue(windowDays = 30) {
  const userId = useAuthStore((s) => s.user?.userId ?? null);
  const isAuthed = useAuthStore((s) => s.status === 'authenticated');

  return useQuery({
    queryKey: reviewQueueKey(userId, windowDays),
    queryFn: ({ signal }) =>
      request<ReviewQueueResponse>(
        `/api/v1/review/queue?windowDays=${windowDays}`,
        { signal },
      ),
    enabled: isAuthed,
    staleTime: 60_000,
  });
}

export function useReviewAgreement(windowDays = 30) {
  const userId = useAuthStore((s) => s.user?.userId ?? null);
  const isAuthed = useAuthStore((s) => s.status === 'authenticated');

  return useQuery({
    queryKey: reviewAgreementKey(userId, windowDays),
    queryFn: () =>
      request<AgreementResponse>(
        `/api/v1/review/agreement?windowDays=${windowDays}`,
      ),
    enabled: isAuthed,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useGradeDecision(windowDays = 30) {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.userId ?? null);

  return useMutation({
    mutationFn: ({
      decisionId,
      grade,
      notes,
    }: {
      decisionId: string;
      grade: Grade;
      notes?: string;
    }) =>
      request<{ id: string; grade: Grade; reviewedAt: string }>(
        `/api/v1/review/${decisionId}`,
        { method: 'POST', body: { grade, notes } },
      ),
    onSuccess: async (_result, { decisionId }) => {
      const key = reviewQueueKey(userId, windowDays);
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<ReviewQueueResponse>(key, (current) => {
        if (!current?.items.some((item) => item.decisionId === decisionId)) return current;
        return {
          ...current,
          items: current.items.filter((item) => item.decisionId !== decisionId),
          gradedInWindow: current.gradedInWindow + 1,
        };
      });
      void queryClient.invalidateQueries({ queryKey: ['review', 'queue', userId ?? 'anon'] });
      void queryClient.invalidateQueries({ queryKey: ['review', 'agreement', userId ?? 'anon'] });
      void queryClient.invalidateQueries({ queryKey: ['learning', userId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-activity', userId] });
      void queryClient.invalidateQueries({ queryKey: ['calibrationScorecard', userId ?? 'anon'] });
    },
  });
}
