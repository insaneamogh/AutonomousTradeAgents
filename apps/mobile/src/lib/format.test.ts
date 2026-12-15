/**
 * format.ts: pure formatting helpers, no React. Focused on the ghost-P&L
 * pending helpers: a user read "Risk saved $— · 6 marks pending" as broken or
 * unbuilt when the measurement is real and has not finalized yet
 * (docs/IMPL_REFUSAL_LEDGER.md). These turn a bare pending count into text
 * that names WHEN the next mark resolves, from
 * `GhostBucketDto.oldestPendingRemainingTradingDays`. The countdown lives in
 * the caption helpers, never in the value string, because a big numeral
 * cannot truncate and the long form would wrap it across lines.
 */
import {
  currencyOf,
  flattenSummary,
  emptyBucketCaption,
  ghostSideMoney,
  money,
  pendingAwareCaption,
  pendingAwareMoney,
  riskProfileCaption,
  signedMoney,
  stillMarkingCaption,
  wouldHave,
} from './format';

describe('pendingAwareMoney', () => {
  it('renders a real, non-zero amount normally even if some marks are still pending', () => {
    // A bucket can have BOTH finalized dollars and still-marking rows at
    // once — the pending explainer must never hide a real number.
    expect(pendingAwareMoney(1234, 3)).toBe(money(1234));
  });

  it('shows the marks-so-far figure instead of "$—" when the API has one', () => {
    // The Refusal Ledger's whole claim is measured in dollars. A ghost
    // finalizes only after `horizonDays` TRADING days, so for the first
    // week EVERY row is pending and the tile was a bare "$—" while the
    // table already held real marks. Labelled "so far" so a provisional
    // mark can never read as the settled number.
    expect(pendingAwareMoney(0, 6, 163.03)).toBe('$163 so far · 6 still marking');
  });

  it('keeps the bare pending placeholder when there is no mark yet either', () => {
    expect(pendingAwareMoney(0, 6, 0)).toBe('$— · 6 marks pending');
    expect(pendingAwareMoney(0, 6, null)).toBe('$— · 6 marks pending');
  });

  it('renders a genuine zero normally when nothing is pending', () => {
    expect(pendingAwareMoney(0, 0)).toBe(money(0));
  });

  it('renders the bare pending count, singular and plural', () => {
    expect(pendingAwareMoney(0, 6)).toBe('$— · 6 marks pending');
    expect(pendingAwareMoney(null, 1)).toBe('$— · 1 mark pending');
  });
});

describe('pendingAwareCaption', () => {
  it('returns the fallback unchanged once nothing is pending', () => {
    expect(pendingAwareCaption('Losses avoided by vetoes · 30d', 0, 0)).toBe(
      'Losses avoided by vetoes · 30d',
    );
    expect(pendingAwareCaption('Losses avoided by vetoes · 30d', 0, 0, 3)).toBe(
      'Losses avoided by vetoes · 30d',
    );
  });

  it('returns the fallback unchanged when a real, nonzero figure is already showing', () => {
    // 8 of 10 vetoed rows already finalized into a real $500 -- the
    // caption must not claim the whole tile is unresolved next to a
    // value that plainly isn't "$—" (isShowingPending's whole point).
    expect(pendingAwareCaption('Losses avoided by vetoes · 30d', 500, 2, 3)).toBe(
      'Losses avoided by vetoes · 30d',
    );
  });

  it('returns the fallback unchanged when the countdown is not known', () => {
    expect(pendingAwareCaption('Losses avoided by vetoes · 30d', 0, 6)).toBe(
      'Losses avoided by vetoes · 30d',
    );
    expect(pendingAwareCaption('Losses avoided by vetoes · 30d', 0, 6, null)).toBe(
      'Losses avoided by vetoes · 30d',
    );
  });

  it('swaps in a concrete, capitalized countdown exactly when the value is showing "$—"', () => {
    expect(pendingAwareCaption('Losses avoided by vetoes · 30d', 0, 6, 3)).toBe(
      'Finalizes in 3 trading days',
    );
    expect(pendingAwareCaption('Losses avoided by vetoes · 30d', null, 6, 3)).toBe(
      'Finalizes in 3 trading days',
    );
  });

  it('uses the singular "trading day" for exactly one remaining', () => {
    expect(pendingAwareCaption('Missed on declined picks · 30d', 0, 2, 1)).toBe(
      'Finalizes in 1 trading day',
    );
  });

  it('reads "Finalizes any day now" instead of a zero or negative countdown', () => {
    expect(pendingAwareCaption('Missed on declined picks · 30d', 0, 4, 0)).toBe(
      'Finalizes any day now',
    );
  });
});

describe('stillMarkingCaption', () => {
  // First argument is the bucket TOTAL (`GhostBucketDto.count`) — that is
  // what both call sites pass — so the finalised subset is total minus
  // pending. Reading it as "already finalised" is what produced the live
  // "6 finalised · 6 still marking" for a bucket where nothing had.
  it('omits the pending clause entirely once nothing is left marking', () => {
    expect(stillMarkingCaption(10, 0)).toBe('10 finalised');
    expect(stillMarkingCaption(10, 0, 3)).toBe('10 finalised');
  });

  it('falls back to the bare "still marking" count when the countdown is not supplied', () => {
    expect(stillMarkingCaption(8, 2)).toBe('6 finalised · 2 still marking');
  });

  it('names a concrete countdown alongside the still-marking count', () => {
    expect(stillMarkingCaption(8, 2, 3)).toBe(
      '6 finalised · 2 still marking — finalizes in 3 trading days',
    );
  });

  it('reports zero finalised when every row in the bucket is still marking', () => {
    // The live Insights render on 2026-09-01: six vetoed ghosts, all
    // `partial`, and the caption claimed all six had finalised while the
    // value beside it read "$—".
    expect(stillMarkingCaption(6, 6, 3)).toBe(
      '0 finalised · 6 still marking — finalizes in 3 trading days',
    );
  });

  it('reads "finalizes any day now" instead of a zero countdown', () => {
    expect(stillMarkingCaption(0, 2, 0)).toBe('0 finalised · 2 still marking — finalizes any day now');
  });
});

describe('riskProfileCaption', () => {
  // The real 2026-09-01 fix this covers: the API never sent `riskProfile`
  // at all (always undefined in production), AND separately the aggressive
  // caption text itself still said "12%" a full day after the real cap
  // dropped to 7.5% — this test would have caught either regression.
  it('names the real caps for the aggressive profile', () => {
    expect(riskProfileCaption('aggressive_paper')).toBe('under the 1.5%/7.5% aggressive caps');
  });

  it('names the real caps for the conservative profile', () => {
    expect(riskProfileCaption('conservative')).toBe('under the 1%/5% conservative caps');
  });

  it('falls back to a generic disclosure only when the profile is genuinely absent', () => {
    expect(riskProfileCaption(undefined)).toBe('risk profile disclosure pending');
    expect(riskProfileCaption(null)).toBe('risk profile disclosure pending');
  });

  it('names an unrecognised profile literally rather than silently hiding it', () => {
    expect(riskProfileCaption('some_future_profile')).toBe('under the "some_future_profile" risk profile');
  });
});

describe('ghostSideMoney', () => {
  it('shows the un-netted side when the settled figure floored to zero', () => {
    // The live 2026-09-04 case: 101 real marks priced from Alpaca option
    // quotes held $30,788 of avoided losses AND $32,967 of blocked gains,
    // netting +$2,179. `savedUsd = max(0, -2179) = 0` floored the tile to
    // "$—" — rendering "our vetoes cost us money" identically to "no data".
    expect(ghostSideMoney(0, 30788)).toBe(money(30788));
  });

  it('prefers the settled figure when there is one', () => {
    expect(ghostSideMoney(1234, 9999)).toBe(money(1234));
  });

  it('returns null when there is genuinely nothing on either side', () => {
    expect(ghostSideMoney(0, 0)).toBeNull();
    expect(ghostSideMoney(null, null)).toBeNull();
    expect(ghostSideMoney(undefined, undefined)).toBeNull();
  });
});

describe('emptyBucketCaption', () => {
  it('names an empty bucket rather than letting it read as a measured zero', () => {
    // `declined` has zero rows because auto-approve is on and nothing is
    // ever declined by hand — that is absent data, not a $0 result.
    expect(emptyBucketCaption(0, 'Nothing declined by hand')).toBe(
      'Nothing declined by hand',
    );
  });

  it('defers to the normal caption once the bucket has rows', () => {
    expect(emptyBucketCaption(4, 'Nothing declined by hand')).toBeNull();
  });
});

describe('flattenSummary', () => {

  it('names what is still open and why', () => {
    expect(
      flattenSummary({
        positions: [
          { symbol: 'NVDA', closed: true, error: null },
          { symbol: 'AMD', closed: false, error: 'risk_vetoed' },
          { symbol: 'GILD', closed: true, error: null },
        ],
        autoApproveRevoked: 1,
      }),
    ).toBe('2 of 3 closes started. Auto-approve is off. Still open: AMD (Risk vetoed).');
  });

  it('says so when everything started closing', () => {
    expect(
      flattenSummary({ positions: [{ symbol: 'NVDA', closed: true, error: null }], autoApproveRevoked: 0 }),
    ).toBe('1 of 1 close started. Auto-approve is off.');
  });

  it('handles an empty book', () => {
    expect(flattenSummary({ positions: [], autoApproveRevoked: 1 })).toBe(
      'Nothing was open. Auto-approve is off.',
    );
  });
});


describe('currency by market', () => {
  it('reads an Indian exchange prefix as rupees and anything else as dollars', () => {
    expect(currencyOf('NSE:RELIANCE')).toBe('INR');
    expect(currencyOf('NFO:NIFTY26OCT25000CE')).toBe('INR');
    expect(currencyOf('NVDA')).toBe('USD');
    expect(currencyOf('NVDA260918C00250000')).toBe('USD');
    expect(currencyOf(null)).toBe('USD');
  });

  it('formats rupees with the Indian grouping and never as dollars', () => {
    expect(money(120450, 'INR', 2)).toBe('₹1,20,450.00');
    expect(signedMoney(-3900, 'INR')).toBe('−₹3,900');
    expect(signedMoney(1204.5, 'USD', 2)).toBe('+$1,204.50');
  });
});

describe('wouldHave', () => {
  it('renders a ghost with no mark as pending, never $0', () => {
    expect(wouldHave(null, null)).toEqual({ value: null, label: 'pending', provisional: false });
  });

  it('labels a ghost that would have lost money as saved', () => {
    expect(wouldHave(-340, null)).toEqual({ value: -340, label: 'saved', provisional: false });
  });

  it('labels a ghost that would have made money as missed, not hidden', () => {
    expect(wouldHave(95, null)).toEqual({ value: 95, label: 'missed', provisional: false });
  });

  it('falls back to the provisional mark when nothing has settled yet', () => {
    // 2026-09-04: every marked refusal was still partial and every row said
    // "pending" while the table already held real counterfactuals.
    expect(wouldHave(null, 163)).toEqual({ value: 163, label: 'missed', provisional: true });
  });
});
