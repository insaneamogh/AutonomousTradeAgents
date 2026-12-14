/** Daily P&L as shown in the desktop header, in percentage points. */
export function displayDailyPnl(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const rounded = Number(Math.abs(value).toFixed(2));
  return rounded === 0 ? 0 : Math.sign(value) * rounded;
}
