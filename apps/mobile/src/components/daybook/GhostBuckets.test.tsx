/**
 * Ghost P&L honesty rules (docs/IMPL_REFUSAL_LEDGER.md section 4): a trim is
 * never counted as a veto, a bucket that is still marking says when it
 * finalizes, and the long countdown stays in captions, never the value line.
 */
import type * as UtilsModule from '../../../../../packages/ui/src/utils';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';
import type { GhostSummaryResponse, VetoLedgerResponse } from '@app/shared-types';

import { useGhostSummary } from '@/hooks/useInsights';

import { GhostBuckets, TrimList } from './GhostBuckets';

jest.mock('@/hooks/useInsights');
jest.mock('@app/ui', () => ({
  ...jest.requireActual<typeof UtilsModule>('../../../../../packages/ui/src/utils'),
  Skeleton: 'Skeleton',
}));

const SUMMARY: GhostSummaryResponse = {
  windowDays: 30,
  asOf: '2026-08-31T00:00:00Z',
  vetoed: { count: 10, ghostPnl: -500, pendingCount: 2, oldestPendingTriggeredAt: null, oldestPendingRemainingTradingDays: 3 },
  declined: { count: 4, ghostPnl: 0, pendingCount: 4, oldestPendingTriggeredAt: null, oldestPendingRemainingTradingDays: 1 },
  savedUsd: 500,
  missedUsd: 0,
};

const text = (element: React.ReactElement) => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(element);
  });
  const json = JSON.stringify(tree.toJSON());
  act(() => tree.unmount());
  return json;
};

describe('GhostBuckets', () => {
  it('keeps the "Upside missed" value short and moves the countdown to its caption', () => {
    jest.mocked(useGhostSummary).mockReturnValue({ data: SUMMARY, isLoading: false, isError: false } as ReturnType<typeof useGhostSummary>);
    const json = text(<GhostBuckets market="US" currency="USD" />);
    expect(json).toContain('$— · 4 marks pending');
    expect(json).toContain('Finalizes in 1 trading day');
    expect(json).not.toContain('$— · 4 marks pending — finalizes');
  });

  it('names the same countdown on the still-marking caption of a bucket', () => {
    jest.mocked(useGhostSummary).mockReturnValue({ data: SUMMARY, isLoading: false, isError: false } as ReturnType<typeof useGhostSummary>);
    expect(text(<GhostBuckets market="US" currency="USD" />)).toContain('8 finalised · 2 still marking — finalizes in 3 trading days');
  });

  it('formats rupees for the INR ledger, never dollars', () => {
    jest.mocked(useGhostSummary).mockReturnValue({ data: SUMMARY, isLoading: false, isError: false } as ReturnType<typeof useGhostSummary>);
    const json = text(<GhostBuckets market="IN" currency="INR" />);
    expect(json).toContain('₹500');
    expect(json).not.toContain('$500');
  });

  it('says so when the summary cannot load', () => {
    jest.mocked(useGhostSummary).mockReturnValue({ data: undefined, isLoading: false, isError: true } as ReturnType<typeof useGhostSummary>);
    expect(text(<GhostBuckets market="US" currency="USD" />)).toContain('Ghost P&L is unavailable');
  });
});

describe('TrimList', () => {
  const ledger = { totalVetoes: 13, totalTrims: 3, trims: [{ rule: 'pdt_block', count: 3 }] } as unknown as VetoLedgerResponse;

  it('lists trims on their own and says they are not among the vetoes', () => {
    const json = text(<TrimList ledger={ledger} />);
    expect(json).toContain('Risk also shrank 3 trades');
    expect(json).toContain('It never counts toward the ');
    expect(json).toContain('13');
  });

  it('says plainly when nothing was shrunk', () => {
    expect(text(<TrimList ledger={{ ...ledger, totalTrims: 0, trims: [] }} />)).toContain('No trims in this window');
  });
});
