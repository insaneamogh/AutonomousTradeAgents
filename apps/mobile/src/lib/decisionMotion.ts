import type { TimelineEventDto } from '@app/shared-types';

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export function recordedExecution(events: TimelineEventDto[]) {
  const proposal = events.find((event) => event.kind === 'proposed')?.data;
  const order = events.find((event) =>
    event.kind === 'order_submitted' && (!event.data.side || event.data.side === proposal?.side)
  )?.data;
  const fills = events.flatMap((event, index) =>
    event.kind === 'filled' && positive(event.data.qty) &&
      (!event.data.orderId || event.data.orderId === order?.orderId)
      ? [{
          qty: event.data.qty,
          key: typeof event.data.fillId === 'string' ? event.data.fillId : `${event.at}-${index}`,
          broker: event.data.source === 'broker',
        }]
      : [],
  );
  const requested = order?.qty ?? proposal?.qty;
  const confirmed = fills.reduce((total, fill) => total + fill.qty, 0);
  if (!fills.length && (!order || !positive(requested))) return null;
  const qty = positive(requested) ? requested : null;
  return {
    confirmed,
    orderStatus: typeof order?.status === 'string' ? order.status.replaceAll('_', ' ') : null,
    requested: qty,
    remaining: qty === null ? 0 : Math.max(0, qty - confirmed),
    unit: proposal?.isOption === true ? 'contracts' : proposal?.isOption === false ? 'shares' : 'units',
    fills,
  };
}

export function riskVerdict(events: TimelineEventDto[]) {
  return events.find((event) => event.kind === 'risk_verdict' && event.data.approved === false);
}
