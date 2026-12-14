import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { request } from '@/lib/api';
import { reviewQueueKey, useGradeDecision, type ReviewQueueResponse } from './useReview';

jest.mock('@/lib/api', () => ({ request: jest.fn() }));
jest.mock('@/stores/authStore', () => ({
  useAuthStore: (select: (state: { user: { userId: string } }) => unknown) =>
    select({ user: { userId: 'operator' } }),
}));

const queue: ReviewQueueResponse = {
  items: [{
    decisionId: 'closed-trade',
    triggeredAt: '2026-12-10T10:00:00Z',
    symbol: 'MSFT',
    side: 'BUY',
    qty: 2,
    fillQty: 2,
    fillAvgPrice: 410,
    realizedPnl: 20,
    selectedStrategy: 'breakout',
    selectorConfidence: 0.8,
    bullCase: 'Momentum',
    bearCase: 'Low volume',
    regime: null,
  }],
  totalInWindow: 3,
  gradedInWindow: 2,
};

it('advances the queue and count only after the grade is saved', async () => {
  const client = new QueryClient();
  const key = reviewQueueKey('operator', 30);
  client.setQueryData(key, queue);
  let finish!: (value: { id: string; grade: 'good'; reviewedAt: string }) => void;
  jest.mocked(request)
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let save!: ReturnType<typeof useGradeDecision>['mutateAsync'];
  function Harness() {
    save = useGradeDecision().mutateAsync;
    return null;
  }
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
  });

  await act(async () => {
    await expect(save({ decisionId: 'closed-trade', grade: 'good' })).rejects.toThrow('offline');
  });
  expect(client.getQueryData(key)).toEqual(queue);

  let saving!: ReturnType<typeof save>;
  await act(async () => {
    saving = save({ decisionId: 'closed-trade', grade: 'good' });
    await Promise.resolve();
  });
  expect(client.getQueryData(key)).toEqual(queue);

  await act(async () => {
    finish({ id: 'grade-1', grade: 'good', reviewedAt: '2026-12-14T10:00:00Z' });
    await saving;
  });
  expect(client.getQueryData(key)).toEqual({ items: [], totalInWindow: 3, gradedInWindow: 3 });
  act(() => tree.unmount());
  client.clear();
});
