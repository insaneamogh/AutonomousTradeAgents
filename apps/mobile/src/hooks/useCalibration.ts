/** useCalibrationScorecard — monthly agreement + override outcomes. */

import { useQuery } from '@tanstack/react-query';
import type { ScorecardResponse } from '@app/shared-types';

import { useAuthStore } from '@/stores/authStore';
import { request } from '@/lib/api';

export function useCalibrationScorecard(windowDays = 180) {
  const userId = useAuthStore((s) => s.user?.userId);
  return useQuery<ScorecardResponse>({
    queryKey: ['calibrationScorecard', userId ?? 'anon', windowDays],
    enabled: !!userId,
    queryFn: ({ signal }) =>
      request<ScorecardResponse>(`/api/v1/review/scorecard?windowDays=${windowDays}`, { signal }),
    staleTime: 60_000,
    retry: false,
  });
}
