/** Where today's US regular session (9:30–16:00 New York) stands. */
export interface MarketSession {
  open: boolean;
  /** 0 at the opening bell, 1 at the close; 0 when closed. */
  progress: number;
  label: string;
}

const OPEN_MINUTE = 9 * 60 + 30;
const CLOSE_MINUTE = 16 * 60;

/**
 * `brokerOpen` is the server's market clock when it has one. It wins when it
 * says closed (holidays and early closes are not knowable from the clock).
 */
export function marketSession(now: Date, brokerOpen?: boolean | null): MarketSession {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const minute = (Number(part('hour')) % 24) * 60 + Number(part('minute'));
  const weekend = part('weekday') === 'Sat' || part('weekday') === 'Sun';
  const open = !weekend && minute >= OPEN_MINUTE && minute < CLOSE_MINUTE && brokerOpen !== false;
  const progress = open ? (minute - OPEN_MINUTE) / (CLOSE_MINUTE - OPEN_MINUTE) : 0;
  // Without the server's clock a weekday holiday would read as open.
  const source = brokerOpen == null ? ', by the clock' : '';
  return {
    open,
    progress,
    label: open
      ? `US market open · ${Math.round(progress * 100)}% through the session${source}`
      : `US market closed${source}`,
  };
}
