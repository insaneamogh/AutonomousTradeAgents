import { useQuery } from '@tanstack/react-query';
import type { ActivityEntryDto } from '@app/shared-types';

import { request } from '@/lib/api';
import { QK } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/authStore';

export function useActivity(limit: number = 50) {
  const userId = useAuthStore((s) => s.user?.userId);
  return useQuery<ActivityEntryDto[]>({
    queryKey: [...QK.activity(limit), userId],
    enabled: !!userId,
    queryFn: ({ signal }) =>
      request<ActivityEntryDto[]>(`/api/v1/activity?limit=${limit}`, { signal }),
  });
}
