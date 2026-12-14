import type { ScorecardMonth } from '@app/shared-types';

export function monthLabel(month: string, monthFormat: 'long' | 'short') {
  const date = new Date(`${month}-01T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? month
    : date.toLocaleDateString(undefined, { month: monthFormat, timeZone: 'UTC' });
}

export function monthAgreement(month: ScorecardMonth) {
  return (month.totalScored ?? month.totalReviewed) > 0
    ? Math.max(0, Math.min(100, month.agreementPct))
    : null;
}
