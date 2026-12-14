import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

export function useApprovalWindow(expiresAt?: string | null) {
  const deadline = expiresAt ? Date.parse(expiresAt) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      if (current < deadline) timer = setTimeout(tick, Math.min(1000, deadline - current));
    }
    tick();
    const subscription = AppState.addEventListener('change', tick);
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [deadline]);

  const seconds = Number.isFinite(deadline)
    ? Math.max(0, Math.ceil((deadline - Math.max(now, Date.now())) / 1000))
    : null;
  const label = seconds === null ? null
    : seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
    : seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    : `${seconds}s`;

  return { seconds, label, closed: seconds === 0, isClosed: () => Date.now() >= deadline };
}
