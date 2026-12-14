import type { AccountHistoryPoint, CouncilProgressEvent } from '@app/shared-types';

export function snapshotAt(points: AccountHistoryPoint[], fraction: number) {
  const first = points[0],
    last = points[points.length - 1];
  if (!first || !last) return undefined;
  const start = Date.parse(first.capturedAt);
  const t = start + fraction * (Date.parse(last.capturedAt) - start);
  return points.reduce((a, b) =>
    Math.abs(Date.parse(a.capturedAt) - t) <= Math.abs(Date.parse(b.capturedAt) - t) ? a : b,
  );
}
export function councilState(events: CouncilProgressEvent[]) {
  const seen = new Map<string, CouncilProgressEvent>();
  for (const event of events)
    if ((seen.get(event.node)?.seq ?? -1) < event.seq) seen.set(event.node, event);
  const rows = Array.from(seen.values());
  return {
    done: rows.filter((r) => r.status === 'completed').length,
    skipped: rows.filter((r) => r.status === 'skipped').length,
    active: rows
      .filter((r) => r.status === 'started')
      .map((r) => r.node.replace(/_/g, ' '))
      .join(', '),
  };
}
export function parseSize(draft: string, qty: number) {
  const match =
    /^size_pct[ \t]*=[ \t]*([1-9]\d?|100)[ \t]*\r?\nmax_shares[ \t]*=[ \t]*([1-9]\d{0,5})$/.exec(
      draft.trim(),
    );
  return match ? Math.min(Math.floor((qty * Number(match[1])) / 100), Number(match[2])) : null;
}
