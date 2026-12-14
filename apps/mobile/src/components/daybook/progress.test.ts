import { councilState, parseSize, snapshotAt } from './progress';

test('a replay never enlarges the pending order or accepts expressions', () => {
  expect(parseSize('size_pct = 50\nmax_shares = 10', 8)).toBe(4);
  expect(parseSize('size_pct = 50\nmax_shares = 10', 1)).toBe(0);
  expect(parseSize('size_pct = 100\nmax_shares = 3', 8)).toBe(3);
  expect(parseSize('size_pct = 150\nmax_shares = 10', 8)).toBeNull();
  expect(parseSize('size_pct = 50\nmax_shares = run()', 8)).toBeNull();
});
test('scrubbing snaps to recorded timestamps across gaps', () => {
  const points = [0, 1, 10].map((m) => ({
    capturedAt: new Date(m * 60000).toISOString(),
    equity: m,
  }));
  expect(snapshotAt(points, 0.3)).toBe(points[1]);
  expect(snapshotAt(points, 0.6)).toBe(points[2]);
  expect(snapshotAt([], 0)).toBeUndefined();
});
test('poll replays preserve skipped and completed outcomes', () => {
  const base = { at: '2026-10-05', summary: null };
  expect(
    councilState([
      { ...base, node: 'router', status: 'completed', seq: 2 },
      { ...base, node: 'router', status: 'started', seq: 1 },
      { ...base, node: 'technical', status: 'skipped', seq: 3 },
      { ...base, node: 'macro', status: 'started', seq: 4 },
    ]),
  ).toEqual({ done: 1, skipped: 1, active: 'macro' });
});
