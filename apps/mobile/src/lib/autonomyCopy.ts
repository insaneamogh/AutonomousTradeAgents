/**
 * Plain sentences for the autonomy headline. The server's headline carries
 * configuration names; those belong in the System status checklist only.
 */
import type { AutonomyStatus } from '@/hooks/useAutonomy';

const BLOCKED: Record<string, string> = {
  llm: 'no AI model is available.',
  scheduler: 'scheduled sweeps are turned off.',
  broker: 'the broker connection needs attention.',
  breaker: 'the drawdown breaker has halted trading.',
  trading_mode: 'the trading mode needs attention.',
  spend: 'today’s AI review budget is used up.',
  data: 'market data is unavailable.',
};

export function plainHeadline(status: AutonomyStatus): string {
  if (status.state !== 'blocked') return status.headline;
  const first = status.checks.find((c) => c.severity === 'blocker' && !c.ok);
  return `Blocked: ${(first && BLOCKED[first.id]) ?? 'a system check is failing.'}`;
}
