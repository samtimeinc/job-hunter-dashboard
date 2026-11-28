import { useCallback, useState } from 'react';
import { api } from './api/client.js';
import { JobCard } from './components/JobCard.js';
import { SettingsModal } from './components/SettingsModal.js';
import { StatsHeader } from './components/StatsHeader.js';
import { useHiddenJobs } from './hooks/useHiddenJobs.js';
import { usePanels } from './hooks/usePanels.js';
import { useStats } from './hooks/useStats.js';

/** Cards shown per panel tab in the 4×4 grid. */
const PANEL_SIZE = 16;
/** Skeleton count for the uncapped Hidden tab (row count unknown until loaded). */
const HIDDEN_SKELETON = 8;

const TAB_STORAGE_KEY = 'jobhunt.dashboardTab';

type TabKey = 'best-fits' | 'closing-soon' | 'hidden';

const TABS: { key: TabKey; label: string; subtitle: string }[] = [
  { key: 'best-fits', label: 'Best fits', subtitle: 'scored on harvest criteria' },
  { key: 'closing-soon', label: 'Closing soon', subtitle: 'closest to expiration first' },
  { key: 'hidden', label: 'Hidden', subtitle: 'most recently hidden first' },
];

/** Restore the last viewed tab (default Best fits on a fresh browser). */
function initialTab(): TabKey {
  const saved = window.localStorage.getItem(TAB_STORAGE_KEY);
  return saved === 'closing-soon' || saved === 'hidden' ? saved : 'best-fits';
}

function CardSkeleton() {
  return <div className="h-44 animate-pulse rounded-xl bg-slate-200" />;
}

function EmptyState({ children }: { children: string }) {
  return (
    <div className="rounded-xl bg-white p-6 text-sm text-slate-500 ring-1 ring-slate-200 sm:col-span-2 lg:col-span-4">
      {children}
    </div>
  );
}

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [tab, setTabState] = useState<TabKey>(initialTab);

  const { stats, loading: statsLoading, refresh: refreshStats } = useStats();
  const { data: panels, loading: panelsLoading, error, refresh: refreshPanels } = usePanels();
  const {
    jobs: hiddenJobs,
    loading: hiddenLoading,
    error: hiddenError,
    refresh: refreshHidden,
  } = useHiddenJobs();

  const setTab = useCallback((next: TabKey) => {
    setTabState(next);
    window.localStorage.setItem(TAB_STORAGE_KEY, next);
  }, []);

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
      await Promise.all([refreshPanels(), refreshStats(), refreshHidden()]);
    } catch (err) {
      setScanMessage(`Cleanup failed: ${(err as Error).message}`);
    } finally {
      setCleaning(false);
    }
  }, [refreshPanels, refreshStats, refreshHidden]);

  // Confirmations live in the card itself (in-card slide-in panel) — these
  // handlers are only the API call + refresh.
  const hideJob = useCallback(
    async (job: { id: string; title: string }) => {
      try {
        await api.hideJob(job.id);
        setScanMessage(`Hidden "${job.title}".`);
        await Promise.all([refreshPanels(), refreshStats(), refreshHidden()]);
      } catch (err) {
        setScanMessage(`Hide failed: ${(err as Error).message}`);
      }
    },
    [refreshPanels, refreshStats, refreshHidden],
  );

  const restoreJob = useCallback(
    async (job: { id: string; title: string }) => {
      try {
        await api.unhideJob(job.id);
        setScanMessage(`Restored "${job.title}".`);
        await Promise.all([refreshPanels(), refreshStats(), refreshHidden()]);
      } catch (err) {
        setScanMessage(`Restore failed: ${(err as Error).message}`);
      }
    },
    [refreshPanels, refreshStats, refreshHidden],
  );

  const activeTab = TABS.find((t) => t.key === tab)!;
  const activeError = tab === 'hidden' ? hiddenError : error;
  const hiddenCount = stats?.hiddenCount ?? null;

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

        {/* View toggle — picks which category fills the grid below. */}
        <div
          className="flex w-fit gap-1 rounded-full bg-slate-100 p-1"
          role="tablist"
          aria-label="Dashboard view"
        >
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                tab === t.key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
              {t.key === 'hidden' && hiddenCount !== null && ` (${hiddenCount})`}
            </button>
          ))}
        </div>

        {activeError && (
          <div className="rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-800 ring-1 ring-rose-200">
            {activeError}
          </div>
        )}

        {/* The selected category: title + full-width 4-column card grid. */}
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-bold tracking-tight">{activeTab.label}</h2>
            <span
              className="text-xs text-slate-500"
              title={
                tab === 'best-fits'
                  ? 'Mechanical score over the harvest criteria: role-family keywords, seniority band, location eligibility, data quality'
                  : tab === 'closing-soon'
                    ? "Rows without a published closing date are honestly labelled 'longest posted' — never shown as expiring"
                    : undefined
              }
            >
              {tab === 'hidden' && hiddenCount !== null
                ? `${activeTab.subtitle} · ${hiddenCount} hidden`
                : activeTab.subtitle}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tab !== 'hidden' &&
              panelsLoading &&
              Array.from({ length: PANEL_SIZE }).map((_, i) => <CardSkeleton key={i} />)}
            {tab === 'hidden' &&
              hiddenLoading &&
              Array.from({ length: HIDDEN_SKELETON }).map((_, i) => <CardSkeleton key={i} />)}

            {tab === 'best-fits' &&
              !panelsLoading &&
              (panels?.bestFits.length ? (
                panels.bestFits.map((j) => (
                  <JobCard key={j.id} job={j} showFitScore onHide={hideJob} />
                ))
              ) : (
                <EmptyState>No harvested roles yet — run a scan.</EmptyState>
              ))}

            {tab === 'closing-soon' &&
              !panelsLoading &&
              (panels?.closingSoon.length ? (
                panels.closingSoon.map((j) => <JobCard key={j.id} job={j} onHide={hideJob} />)
              ) : (
                <EmptyState>Nothing harvested yet — run a scan.</EmptyState>
              ))}

            {tab === 'hidden' &&
              !hiddenLoading &&
              (hiddenJobs?.length ? (
                hiddenJobs.map((j) => <JobCard key={j.id} job={j} onRestore={restoreJob} />)
              ) : (
                <EmptyState>
                  No hidden jobs — anything you hide with ✕ lands here.
                </EmptyState>
              ))}
          </div>
        </section>
      </main>

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
