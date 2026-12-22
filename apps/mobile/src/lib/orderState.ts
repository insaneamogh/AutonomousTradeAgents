/**
 * What an approve / close / cancel button may claim. Every state past
 * `checking` comes from a server response; nothing is optimistic.
 */
import type { ClosePositionResponse, DecisionResponse } from '@app/shared-types';
import { strategyLabel } from './decisionText';

export type OrderAction = 'approve' | 'close' | 'cancel';

export type OrderPhase =
  | { kind: 'idle' }
  /** Request in flight: the server is running its risk check and sending. */
  | { kind: 'checking' }
  /** The server took the close; the broker has not confirmed it yet. */
  | { kind: 'submitted' }
  | { kind: 'accepted' }
  | { kind: 'blocked'; rule: string | null }
  | { kind: 'failed' };

export function approvePhase(input: {
  pending: boolean;
  result?: DecisionResponse | null;
  failed?: boolean;
}): OrderPhase {
  if (input.pending) return { kind: 'checking' };
  if (input.failed) return { kind: 'failed' };
  const result = input.result;
  if (!result) return { kind: 'idle' };
  if (result.riskBlocked) return { kind: 'blocked', rule: result.riskVetoRule ?? null };
  return result.executed === true ? { kind: 'accepted' } : { kind: 'failed' };
}

export function closePhase(input: {
  action: 'close' | 'cancel';
  pending: boolean;
  response?: ClosePositionResponse | null;
  /** The 409 detail code when the request was refused. */
  errorCode?: string | null;
  failed?: boolean;
  /** A close was accepted and its fill is still being checked for. */
  awaitingBroker?: boolean;
}): OrderPhase {
  if (input.pending) return { kind: 'checking' };
  if (input.errorCode === 'risk_vetoed' || input.response?.error === 'risk_vetoed') {
    return { kind: 'blocked', rule: 'risk_vetoed' };
  }
  if (input.failed || input.response?.closed === false) return { kind: 'failed' };
  if (input.awaitingBroker) return { kind: 'submitted' };
  if (!input.response?.closed) return { kind: 'idle' };
  return { kind: input.action === 'cancel' ? 'accepted' : 'submitted' };
}

export function orderLabel(action: OrderAction, phase: OrderPhase, idle: string): string {
  switch (phase.kind) {
    case 'idle':
      return idle;
    case 'checking':
      return action === 'cancel' ? 'Cancelling…' : 'Checking risk & submitting…';
    case 'submitted':
      return 'Submitted · awaiting broker';
    case 'accepted':
      return action === 'cancel' ? 'Cancelled' : 'Accepted';
    case 'blocked': {
      const rule = phase.rule && phase.rule !== 'risk_vetoed' ? strategyLabel(phase.rule) : null;
      return rule ? `Blocked · ${rule}` : 'Blocked by a risk rule';
    }
    case 'failed':
      return action === 'approve' ? 'Not confirmed' : action === 'close' ? 'Not closed' : 'Not cancelled';
  }
}
