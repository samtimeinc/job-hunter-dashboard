import type {
  AcknowledgeResponse,
  CleanupResponse,
  DashboardPanelsResponse,
  DashboardSettings,
  JobListResponse,
  ScanResult,
  StatsResponse,
} from '@jobhunt/shared';

/** Thin fetch wrapper that throws on non-2xx. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`${res.status} ${res.statusText}` + (body?.message ? `: ${body.message}` : ''));
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  getPanels: () => request<DashboardPanelsResponse>('/api/panels'),
  getStats: () => request<StatsResponse>('/api/jobs/stats'),
  acknowledge: () => request<AcknowledgeResponse>('/api/jobs/acknowledge', { method: 'POST' }),
  /** Hide one job from the default views (204 No Content on success). */
  hideJob: (id: string) =>
    request<void>(`/api/jobs/${encodeURIComponent(id)}/hide`, { method: 'POST' }),
  /** Restore a hidden job (204 No Content on success). */
  unhideJob: (id: string) =>
    request<void>(`/api/jobs/${encodeURIComponent(id)}/hide`, { method: 'DELETE' }),
  /** One page of the hidden-jobs list, most recently hidden first. The hook
   *  pages through with this until it has everything. */
  getHiddenJobs: (page: number) =>
    request<JobListResponse>(`/api/jobs?visibility=hidden&pageSize=200&page=${page}`),
  getSettings: () => request<DashboardSettings>('/api/settings'),
  saveSettings: (body: DashboardSettings) =>
    request<DashboardSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  /** Scan secret is read from VITE_SCAN_SECRET — only set in single-user deploys. */
  scanNow: () =>
    request<ScanResult[]>('/api/scan', {
      method: 'POST',
      headers: { 'X-Scan-Secret': import.meta.env.VITE_SCAN_SECRET ?? '' },
    }),
  /** Same secret as scanNow — cleanup permanently deletes expired + >180d rows. */
  cleanupJobs: () =>
    request<CleanupResponse>('/api/jobs/cleanup', {
      method: 'POST',
      headers: { 'X-Scan-Secret': import.meta.env.VITE_SCAN_SECRET ?? '' },
    }),
};
