import { useQuery } from '@tanstack/react-query';
import type { AccountResponse } from '@app/shared-types';

import { request } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import type { AccountBroker } from '@/lib/accountBrokers';
import { QK } from '@/lib/queryClient';

export function useAccount(broker: AccountBroker = 'alpaca', enabled = true) {
  const user = useAuthStore((s) => s.user?.userId);
  return useQuery<AccountResponse>({
    queryKey: [...QK.account, user, broker],
    enabled: Boolean(user) && enabled,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      request<AccountResponse>(
        broker === 'alpaca' ? '/api/v1/account' : `/api/v1/account?broker=${broker}`,
        { signal },
      ),
  });
}
