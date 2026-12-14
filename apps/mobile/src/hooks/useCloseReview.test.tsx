import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ClosedPositionDto, ClosedPositionListResponse } from '@app/shared-types';

import { request } from '@/lib/api';
import { useCloseReview } from './useCloseReview';

jest.mock('@/lib/api', () => ({ request: jest.fn() }));

const position: ClosedPositionDto = {
  decisionId: 'target',
  symbol: 'MSFT',
  side: 'BUY',
  direction: 'long',
  qty: 2,
  avgEntryPrice: 410,
  exitPrice: 420,
  exitPriceSource: 'order_fill',
  realizedPnl: 20,
  openedAt: '2026-12-10T10:00:00Z',
  closedAt: '2026-12-14T10:00:00Z',
  closeReason: 'user_manual',
  exitMode: 'manual',
  approvalMode: 'manual',
};

it('waits for the submitted decision in history and refreshes its open and review records', async () => {
  jest.useFakeTimers();
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  function response(positions: ClosedPositionDto[]): ClosedPositionListResponse {
    return { positions, total: positions.length, limit: 100, offset: 0 };
  }
  jest.mocked(request).mockResolvedValue(response([{ ...position, decisionId: 'another-close' }]));
  let state!: ReturnType<typeof useCloseReview>;
  function Harness() {
    state = useCloseReview();
    return null;
  }
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
      await Promise.resolve();
    });
    await act(async () => {
      state.follow('target', 'MSFT');
      await Promise.resolve();
    });
    expect(state.checking).toBe(true);
    expect(state.result).toBeUndefined();

    await act(async () => {
      client.setQueryData(['positions', 'history', { limit: 100, offset: 0 }], response([position]));
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(state.checking).toBe(false);
    expect(state.result).toEqual(position);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['positions'], exact: true });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['review', 'queue'] });

    await act(async () => {
      state.follow('next', 'NVDA');
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(state.checking).toBe(true);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(state.checking).toBe(false);
    expect(state.result).toBeUndefined();
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});
