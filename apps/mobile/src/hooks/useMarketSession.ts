import { useEffect, useState } from 'react';
import { useScannerStatus } from './useScannerStatus';
import { marketSession } from '@/lib/marketSession';

export function useMarketSession() {
  const broker = useScannerStatus().data?.marketOpen;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return marketSession(now, broker);
}
