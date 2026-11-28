import { useCallback, useEffect, useState } from 'react';
import type { Job } from '@jobhunt/shared';
import { api } from '../api/client.js';

const PAGE_SIZE = 200;

/** Every hidden job, most recently hidden first. Unlike the capped panels,
 *  the Hidden tab shows ALL hidden rows — so this pages through /api/jobs
 *  (pageSize=200 per round-trip) until `total` is covered, in parallel. */
export function useHiddenJobs() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const first = await api.getHiddenJobs(1);
      const totalPages = Math.max(1, Math.ceil(first.total / PAGE_SIZE));
      const rest =
        totalPages > 1
          ? await Promise.all(
              Array.from({ length: totalPages - 1 }, (_, i) => api.getHiddenJobs(i + 2)),
            )
          : [];
      setJobs([...first.jobs, ...rest.flatMap((r) => r.jobs)]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { jobs, loading, error, refresh };
}
