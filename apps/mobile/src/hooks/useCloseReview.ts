import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useClosedPositions } from './usePositions';

const CHECK_INTERVAL_MS = 5_000;
const FOLLOW_DURATION_MS = 120_000;

export function useCloseReview() {
  const [submitted, setSubmitted] = useState<{ decisionId: string; symbol: string } | null>(null);
  const [polling, setPolling] = useState(false);
  const queryClient = useQueryClient();
  const decisionId = submitted?.decisionId;
  const history = useClosedPositions({ limit: 100 }, (query) =>
    polling && !query.state.data?.positions.some((position) => position.decisionId === decisionId)
      ? CHECK_INTERVAL_MS
      : false,
  );
  const result = history.data?.positions.find((position) => position.decisionId === decisionId);
  const checking = polling && !result;

  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setPolling(false), FOLLOW_DURATION_MS);
    return () => clearTimeout(timer);
  }, [checking, submitted]);

  useEffect(() => {
    if (!result) return;
    void queryClient.invalidateQueries({ queryKey: ['positions'], exact: true });
    void queryClient.invalidateQueries({ queryKey: ['review', 'queue'] });
  }, [queryClient, result]);

  function follow(decisionId: string, symbol: string) {
    setSubmitted({ decisionId, symbol });
    setPolling(true);
    void history.refetch();
  }

  return { history, result, submitted, checking, follow };
}
