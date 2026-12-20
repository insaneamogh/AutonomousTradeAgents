/**
 * Watchlist hooks — the symbols the agent tracks for this user.
 *
 * The daily council runs over this list (or the default 10 names when the
 * user hasn't curated one). Adds update the cache from the confirmed
 * server response. Removals update it optimistically and roll back on failure.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AddWatchlistRequest, WatchlistAssetClass, WatchlistItemDto } from '@app/shared-types';

import { request } from '@/lib/api';

const WATCHLIST_KEY = ['watchlist'] as const;

export function useWatchlist() {
  return useQuery<WatchlistItemDto[]>({
    queryKey: WATCHLIST_KEY,
    queryFn: ({ signal }) => request<WatchlistItemDto[]>('/api/v1/watchlist', { signal }),
    staleTime: 30_000,
  });
}

/** A plain string keeps every existing call site unchanged and defaults to 'equity'; pass
 * `{ symbol, assetClass }` to request an options-tracked symbol. */
type AddWatchlistInput = string | { symbol: string; assetClass: WatchlistAssetClass };

export function useAddWatchlistSymbol() {
  const qc = useQueryClient();
  return useMutation<WatchlistItemDto, Error, AddWatchlistInput>({
    mutationFn: (input) => {
      const body: AddWatchlistRequest =
        typeof input === 'string' ? { symbol: input } : { symbol: input.symbol, assetClass: input.assetClass };
      return request<WatchlistItemDto>('/api/v1/watchlist', {
        method: 'POST',
        body,
      });
    },
    onSuccess: (saved) => {
      qc.setQueryData<WatchlistItemDto[]>(WATCHLIST_KEY, (items) => [
        saved, ...(items ?? []).filter((item) => item.id !== saved.id),
      ]);
      void qc.invalidateQueries({ queryKey: WATCHLIST_KEY });
    },
  });
}

export function useRemoveWatchlistSymbol() {
  const qc = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: (symbol) =>
      request<void>(`/api/v1/watchlist/${encodeURIComponent(symbol)}`, {
        method: 'DELETE',
      }),
    onMutate: async (symbol) => {
      await qc.cancelQueries({ queryKey: WATCHLIST_KEY });
      const previous = qc.getQueryData<WatchlistItemDto[]>(WATCHLIST_KEY);
      qc.setQueryData<WatchlistItemDto[]>(WATCHLIST_KEY, (old) =>
        (old ?? []).filter((i) => i.symbol !== symbol),
      );
      return { previous };
    },
    onError: (_err, _symbol, ctx) => {
      const previous = (ctx as { previous?: WatchlistItemDto[] } | undefined)?.previous;
      if (previous) qc.setQueryData(WATCHLIST_KEY, previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: WATCHLIST_KEY }),
  });
}

export function useReplaceWatchlist() {
  const qc = useQueryClient();
  return useMutation<void, Error, 'clear' | 'defaults'>({
    mutationFn: (mode) =>
      mode === 'clear'
        ? request<void>('/api/v1/watchlist', { method: 'DELETE' })
        : request<void>('/api/v1/watchlist/defaults', { method: 'POST' }),
    onSuccess: async (_, mode) => {
      await qc.cancelQueries({ queryKey: WATCHLIST_KEY });
      if (mode === 'clear') qc.setQueryData(WATCHLIST_KEY, []);
      await qc.invalidateQueries({ queryKey: WATCHLIST_KEY });
    },
  });
}
