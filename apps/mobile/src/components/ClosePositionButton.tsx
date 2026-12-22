// The "Close now" / "Cancel order" control from app/positions.tsx, kept
// separate so it can be unit-tested without the screen. It deliberately does
// NOT import from the `@app/ui` barrel.
//
// Disabling (not hiding) for a read-only demo session
// (docs/IMPL_DEMO_SESSION.md §4) is deliberate: a judge should still see
// the control and why it's inert, not have it silently vanish.

import { OrderButton } from '@/components/daybook/OrderButton';
import { DEMO_DISABLED_REASON } from '@/lib/demoSession';
import type { OrderPhase } from '@/lib/orderState';

export function ClosePositionButton({
  symbol,
  qty,
  pending,
  phase,
  disabledForDemo,
  onPress,
}: {
  symbol: string;
  qty: number;
  /** True for a working, not-yet-filled order — "Cancel order" instead of "Close now". */
  pending: boolean;
  /** This row's close or cancel, as the server last reported it. */
  phase: OrderPhase;
  disabledForDemo: boolean;
  onPress: () => void;
}) {
  const baseLabel = pending ? `Cancel the working ${symbol} order` : `Close ${qty} ${symbol} now`;
  return (
    <OrderButton
      quiet
      action={pending ? 'cancel' : 'close'}
      phase={phase}
      idleLabel={pending ? 'Cancel order' : 'Close now'}
      disabled={disabledForDemo}
      onPress={onPress}
      accessibilityLabel={disabledForDemo ? `${baseLabel} — ${DEMO_DISABLED_REASON}` : baseLabel}
    />
  );
}
