import { useEffect, useState } from 'react';
import { format, isValid } from 'date-fns';
import type { Job, PanelJob } from '@jobhunt/shared';
import { Salary } from './Salary.js';
import { TimeAgo } from './TimeAgo.js';
import { WorkModeBadge } from './WorkModeBadge.js';

/** Any Job shape renders: PanelJob (closing-soon reasons), FitJob (fit score),
 *  or a plain Job (hidden-tab rows). */
type CardJob = Job & { reason?: PanelJob['reason']; fitScore?: number };

interface Props {
  job: CardJob;
  /** Show the mechanical fit score (best-fits tab only). */
  showFitScore?: boolean;
  /** Renders the ✕ hide button; confirming calls this. */
  onHide?: (job: { id: string; title: string }) => Promise<void> | void;
  /** Renders the ↺ restore button (hidden tab); confirming calls this.
   *  Exactly one of onHide/onRestore per card. */
  onRestore?: (job: { id: string; title: string }) => Promise<void> | void;
}

const SOURCE_LABELS: Record<string, string> = {
  remotive: 'Remotive',
  adzuna: 'Adzuna',
  'active-jobs-db': 'Active Jobs DB',
  usajobs: 'USAJOBS',
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  playwright: 'Portal',
  workday: 'Workday',
  neogov: 'NeoGov',
  icims: 'iCIMS',
  uwhires: 'UWHires',
};

function closesLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!isValid(d)) return null;
  return format(d, 'MMM d');
}

/** Copy for the two in-card confirm flows (hide / restore). */
const ACTIONS = {
  hide: {
    glyph: '✕',
    title: 'Hide this job?',
    note: (t: string) => `“${t}” will disappear from the dashboard panels and counts.`,
    confirm: 'Hide',
    confirmInProgress: 'Hiding…',
    cancel: 'Keep',
    confirmClass: 'btn bg-rose-600 text-white hover:bg-rose-500',
  },
  restore: {
    glyph: '↺',
    title: 'Restore this job?',
    note: (t: string) => `“${t}” will reappear on the dashboard where it belongs.`,
    confirm: 'Restore',
    confirmInProgress: 'Restoring…',
    cancel: 'Cancel',
    confirmClass: 'btn bg-emerald-600 text-white hover:bg-emerald-500',
  },
} as const;

export function JobCard({ job, showFitScore, onHide, onRestore }: Props) {
  const closing = closesLabel(job.closesAt);
  const applyUrl = job.applyUrl ?? job.url;
  const isNew = !job.acknowledgedAt;
  const action = onRestore ? ACTIONS.restore : onHide ? ACTIONS.hide : null;
  /** Confirm mode: job content slid out left, confirm panel slid in. */
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);

  // Escape cancels the in-card confirmation.
  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirming(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirming]);

  const runAction = async () => {
    const handler = onRestore ?? onHide;
    if (!handler || running) return;
    setRunning(true);
    try {
      await handler({ id: job.id, title: job.title });
      // A successful action removes/updates this card via the caller's
      // refresh; if it failed (caller surfaces the error) slide back.
      setConfirming(false);
    } finally {
      setRunning(false);
    }
  };

  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      {/* Front layer — the job content. Slides left while confirming. */}
      <div
        aria-hidden={confirming}
        className={`flex h-full flex-col gap-2.5 p-4 transition-transform duration-300 ease-out motion-reduce:transition-none ${
          confirming ? '-translate-x-full' : 'translate-x-0'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold leading-snug text-slate-900">
            <a
              href={applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-blue-700 hover:underline"
            >
              {job.title}
            </a>
          </h3>
          {showFitScore && (
            <span
              className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold tabular-nums text-blue-800"
              title="Mechanical fit score over the harvest criteria"
            >
              {job.fitScore}
            </span>
          )}
          {action && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              aria-label={`${action.title.replace('?', '')} — ${job.title}`}
              title={action === ACTIONS.restore ? 'Restore this job to the dashboard' : 'Hide this job from the dashboard'}
              className="shrink-0 rounded-full p-1 text-xs leading-none text-slate-300 transition hover:bg-slate-100 hover:text-slate-600"
            >
              {action.glyph}
            </button>
          )}
        </div>

        <div className="text-xs font-medium text-slate-600">{job.company}</div>

        <div className="flex flex-wrap items-center gap-1.5">
          <WorkModeBadge mode={job.workMode} />
          {job.location && (
            <span className="chip max-w-[220px] truncate border-slate-200 bg-slate-50 text-slate-700">
              {job.location}
            </span>
          )}
          {job.seniority && <span className="chip bg-sky-100 text-sky-800">{job.seniority}</span>}
          {job.isTargetCompany && (
            <span className="chip bg-emerald-100 text-emerald-800" title="Watchlist employer">
              ★ WA employer
            </span>
          )}
        </div>

        <div className="flex items-center justify-between text-xs">
          <Salary
            min={job.salaryMin}
            max={job.salaryMax}
            currency={job.salaryCurrency}
            period={job.salaryPeriod}
          />
          <span className="text-slate-400">{SOURCE_LABELS[job.source] ?? job.source}</span>
        </div>

        <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
          <span className="text-slate-500">
            Posted <TimeAgo value={job.postedAt} />
          </span>
          {/* Honest labels: a real closing date only exists when the source
            publishes one; otherwise this is a longest-posted row, never
            "expires soon". */}
          {job.reason === 'longest_posted' ? (
            <span
              className="font-medium text-slate-500"
              title="No closing date published — shown because it has been posted the longest"
            >
              longest posted
            </span>
          ) : closing ? (
            <span className="font-semibold text-rose-600">closes {closing}</span>
          ) : job.reason === 'closing_soon' ? null : (
            <span className="text-slate-400">no close date</span>
          )}
          {isNew && (
            <span className="ml-1 rounded bg-new_badge-bg px-1.5 py-0.5 text-[10px] font-bold uppercase text-new_badge-text">
              new
            </span>
          )}
        </div>
      </div>

      {/* Back layer — the in-card confirm panel, slid in from the right.
          Opaque so it fully covers the content parked underneath it. */}
      {action && (
        <div
          aria-hidden={!confirming}
          className={`absolute inset-0 flex flex-col justify-center gap-2 bg-white p-4 transition-transform duration-300 ease-out motion-reduce:transition-none ${
            confirming ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <p className="text-sm font-semibold text-slate-900">{action.title}</p>
          <p className="text-xs text-slate-500">{action.note(job.title)}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={action.confirmClass}
              onClick={runAction}
              disabled={running}
            >
              {running ? action.confirmInProgress : action.confirm}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setConfirming(false)}
              disabled={running}
            >
              {action.cancel}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
