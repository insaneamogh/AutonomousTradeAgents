/** Symbol-scan funnel — eligible universe -> examined -> cleared the math -> admitted to the LLM. */

import { useQuery } from '@tanstack/react-query';
import type { ScanFunnelResponse } from '@app/shared-types';

import { useAuthStore } from '@/stores/authStore';
import { request } from '@/lib/api';

export function useScanFunnel() {
  const user = useAuthStore((s) => s.user?.userId);
  return useQuery<ScanFunnelResponse>({
    queryKey: ['scanFunnel', user],
    enabled: Boolean(user),
    refetchInterval: 60_000,
    queryFn: ({ signal }) =>
      request<ScanFunnelResponse>('/api/v1/insights/scan-funnel', { signal }),
    staleTime: 60_000,
    retry: false,
  });
}
