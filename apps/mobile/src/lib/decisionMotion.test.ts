import type { TimelineEventDto } from '@app/shared-types';
import { recordedExecution } from './decisionMotion';

function event(kind: TimelineEventDto['kind'], data: TimelineEventDto['data']): TimelineEventDto {
  return { kind, at: null, title: '', detail: '', data };
}

it('lights up confirmed entry fills separately and excludes exit reports', () => {
  const progress = recordedExecution([
    event('proposed', { qty: 8, side: 'BUY', isOption: false }),
    event('order_submitted', { qty: 8, side: 'BUY', orderId: 'entry' }),
    event('filled', { qty: 3, source: 'broker', orderId: 'entry', fillId: 'first' }),
    event('filled', { qty: 2, source: 'broker', orderId: 'entry', fillId: 'second' }),
    event('filled', { qty: 1, source: 'broker', orderId: 'exit' }),
  ]);

  expect(progress).toMatchObject({
    confirmed: 5,
    requested: 8,
    remaining: 3,
    unit: 'shares',
    fills: [{ key: 'first', qty: 3, broker: true }, { key: 'second', qty: 2, broker: true }],
  });
});

it('shows one recorded paper segment and does not fill the remaining quantity', () => {
  expect(recordedExecution([
    event('proposed', { qty: 8, isOption: true }),
    event('filled', { qty: 3, source: 'paper' }),
  ])).toMatchObject({
    confirmed: 3,
    requested: 8,
    remaining: 5,
    unit: 'contracts',
    fills: [{ qty: 3, broker: false }],
  });
});
