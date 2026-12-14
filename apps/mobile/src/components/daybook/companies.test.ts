import { instrument } from './companies';

describe('Daybook company marks', () => {
  it('matches exchange names and OCC contracts to the underlying', () => {
    expect(instrument('NASDAQ:aapl').company?.name).toBe('Apple');
    expect(instrument('TSLA  270115P00230000').company?.name).toBe('Tesla');
    expect(instrument('googl').company?.name).toBe('Alphabet');
  });
  it('never associates Indian symbols with a US mark or currency', () => {
    expect(instrument('NSE:V')).toMatchObject({ currency: 'INR', company: undefined });
    expect(instrument('NFO:ABC').currency).toBe('INR');
  });
  it('falls back for unknown instruments', () => {
    expect(instrument('UNKNOWN').company).toBeUndefined();
    expect(instrument('__proto__').company).toBeUndefined();
  });
});
