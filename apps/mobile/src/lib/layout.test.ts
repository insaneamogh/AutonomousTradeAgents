import { isWideWidth } from './layout';

describe('isWideWidth', () => {
  it('switches from tabs to the rail at exactly 900', () => {
    expect(isWideWidth(899)).toBe(false);
    expect(isWideWidth(900)).toBe(true);
    expect(isWideWidth(1440)).toBe(true);
  });
});
