import { useCallback, useEffect, useState } from 'react';
import type { DashboardPanelsResponse } from '@jobhunt/shared';
import { api } from '../api/client.js';

interface UsePanelsState {
  data: DashboardPanelsResponse | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/** Fetches the two dashboard panels (best fits + closing soon). */
export function usePanels(): UsePanelsState {
  const [data, setData] = useState<DashboardPanelsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.getPanels());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { data, loading, error, refresh };
}
