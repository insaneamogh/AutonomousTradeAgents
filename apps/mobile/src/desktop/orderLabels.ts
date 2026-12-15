import type { ApprovalProposalDto } from '@app/shared-types';

function shortDate(iso: string): string | null {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime())
    ? null
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "Buy 4 Dec 18 $225 calls" or "Buy 90 shares": what the order actually is. */
export function pickTitle(pick: ApprovalProposalDto): string {
  const verb = pick.side === 'BUY' ? 'Buy' : pick.opensShort ? 'Short' : 'Sell';
  if (pick.isOption && pick.strike != null) {
    const exp = pick.expiryDate ? shortDate(pick.expiryDate) : null;
    const kind = pick.contractType === 'put' ? 'put' : 'call';
    return `${verb} ${pick.qty} ${exp ? `${exp} ` : ''}$${pick.strike} ${kind}${pick.qty === 1 ? '' : 's'}`;
  }
  return `${verb} ${pick.qty} share${pick.qty === 1 ? '' : 's'}`;
}

export function rangePct(
  stop: number | null | undefined,
  target: number | null | undefined,
  last: number | null | undefined,
): number | null {
  if (stop == null || target == null || last == null || target <= stop) return null;
  return Math.max(0, Math.min(100, ((last - stop) / (target - stop)) * 100));
}
