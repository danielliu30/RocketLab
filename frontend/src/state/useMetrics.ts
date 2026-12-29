/** Polls GET /metrics so the dashboard panel shows live counters.
 * Failures keep the last snapshot — the panel is observational, not load-bearing. */

import { useEffect, useRef, useState } from 'react';

import { api } from '../api/client';
import type { Metrics } from '../api/types';

const POLL_MS = 3000;

export function useMetrics(): Metrics | null {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const tick = async () => {
      // Skip polls while the tab is hidden; document is absent off-web.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const data = await api.getMetrics();
        if (alive.current) setMetrics(data);
      } catch {
        // keep last snapshot
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, []);

  return metrics;
}
