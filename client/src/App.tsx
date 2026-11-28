import { useCallback, useState } from 'react';
import { api } from './api/client.js';
import { JobCard } from './components/JobCard.js';
import { SettingsModal } from './components/SettingsModal.js';
import { StatsHeader } from './components/StatsHeader.js';
import { usePanels } from './hooks/usePanels.js';
import { useStats } from './hooks/useStats.js';

const PANEL_SIZE = 4;

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const { stats, loading: statsLoading, refresh: refreshStats } = useStats();
  const { data: panels, loading: panelsLoading, error, refresh: refreshPanels } = usePanels();

  const acknowledgeNew = useCallback(async () => {
    try {
      await api.acknowledge();
      await Promise.all([refreshPanels(), refreshStats()]);
    } catch {
      /* surface in next render */
    }
  }, [refreshPanels, refreshStats]);

  const triggerScan = useCallback(async () => {
    setScanning(true);
    setScanMessage(null);
    try {
      const results = await api.scanNow();
      const totalInserted = results.reduce((sum, r) => sum + r.inserted, 0);
      const totalFetched = results.reduce((sum, r) => sum + r.fetched, 0);
      const errorCount = results.filter((r) => r.errors.length).length;
      setScanMessage(
        `Fetched ${totalFetched}, added ${totalInserted} new. ` +
          (errorCount ? `${errorCount} source(s) reported errors.` : ''),
      );
      await Promise.all([refreshPanels(), refreshStats()]);
    } catch (err) {
      setScanMessage(`Scan failed: ${(err as Error).message}`);
    } finally {
      setScanning(false);
    }
  }, [refreshPanels, refreshStats]);

  const runCleanup = useCallback(async () => {
    const confirmed = window.confirm(
      'Delete expired postings and postings older than 180 days? This cannot be undone.',
    );
    if (!confirmed) return;
    setCleaning(true);
    setScanMessage(null);
    try {
      const result = await api.cleanupJobs();
      setScanMessage(
        result.deletedTotal > 0
          ? `Cleanup removed ${result.deletedTotal} posting${result.deletedTotal === 1 ? '' : 's'} ` +
            `(${result.deletedExpired} expired, ${result.deletedOld} older than 180 days).`
          : 'Nothing to clean — no expired or 180-day-old postings.',
      );
      await Promise.all([refreshPanels(), refreshStats()]);
    } catch (err) {
      setScanMessage(`Cleanup failed: ${(err as Error).message}`);
    } finally {
      setCleaning(false);
    }
  }, [refreshPanels, refreshStats]);

  const hideJob = useCallback(
    async (job: { id: string; title: string }) => {
      const confirmed = window.confirm(
        `Hide "${job.title}"? It will disappear from the dashboard panels and counts.`,
      );
      if (!confirmed) return;
      try {
        await api.hideJob(job.id);
        setScanMessage(`Hidden "${job.title}".`);
        await Promise.all([refreshPanels(), refreshStats()]);
      } catch (err) {
        setScanMessage(`Hide failed: ${(err as Error).message}`);
      }
    },
    [refreshPanels, refreshStats],
  );

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Job Hunt Dashboard</h1>
            <p className="text-sm text-slate-500">Early-career IT roles — Washington State</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-secondary" onClick={() => setSettingsOpen(true)}>
              ⚙ Settings
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={runCleanup}
              disabled={cleaning}
              title="Delete expired postings and postings older than 180 days"
            >
              {cleaning ? 'Cleaning…' : '🧹 Cleanup'}
            </button>
            <button type="button" className="btn-primary" onClick={triggerScan} disabled={scanning}>
              {scanning ? 'Scanning…' : '↻ Refresh now'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-6 py-6">
        {scanMessage && (
          <div className="rounded-xl bg-slate-900 px-4 py-2 text-sm text-white">{scanMessage}</div>
        )}

        <StatsHeader stats={stats} loading={statsLoading} />

        {stats && stats.newSinceLastVisit > 0 && (
          <div className="flex items-center justify-between rounded-xl bg-new_badge-bg px-4 py-2 text-new_badge-text">
            <span className="font-medium">
              {stats.newSinceLastVisit} new role{stats.newSinceLastVisit === 1 ? '' : 's'} since
              your last visit
            </span>
            <button type="button" className="btn-primary text-xs" onClick={acknowledgeNew}>
              Mark all seen
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-800 ring-1 ring-rose-200">
            {error}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Panel 1 — best fits */}
          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-base font-bold tracking-tight">Best fits</h2>
              <span
                className="text-xs text-slate-500"
                title="Mechanical score over the harvest criteria: role-family keywords, seniority band, location eligibility, data quality"
              >
                scored on harvest criteria
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {panelsLoading &&
                Array.from({ length: PANEL_SIZE }).map((_, i) => (
                  <div key={i} className="h-44 animate-pulse rounded-xl bg-slate-200" />
                ))}
              {!panelsLoading &&
                (panels?.bestFits.length ? (
                  panels.bestFits.map((j) => (
                    <JobCard key={j.id} job={j} showFitScore onHide={hideJob} />
                  ))
                ) : (
                  <div className="rounded-xl bg-white p-6 text-sm text-slate-500 ring-1 ring-slate-200 sm:col-span-2">
                    No harvested roles yet — run a scan.
                  </div>
                ))}
            </div>
          </section>

          {/* Panel 2 — closing soon */}
          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-base font-bold tracking-tight">Closing soon</h2>
              <span className="text-xs text-slate-500" title="Rows without a published closing date are honestly labelled 'longest posted' — never shown as expiring">
                closest to expiration first
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {panelsLoading &&
                Array.from({ length: PANEL_SIZE }).map((_, i) => (
                  <div key={i} className="h-44 animate-pulse rounded-xl bg-slate-200" />
                ))}
              {!panelsLoading &&
                (panels?.closingSoon.length ? (
                  panels.closingSoon.map((j) => <JobCard key={j.id} job={j} onHide={hideJob} />)
                ) : (
                  <div className="rounded-xl bg-white p-6 text-sm text-slate-500 ring-1 ring-slate-200 sm:col-span-2">
                    Nothing harvested yet — run a scan.
                  </div>
                ))}
            </div>
          </section>
        </div>
      </main>

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
