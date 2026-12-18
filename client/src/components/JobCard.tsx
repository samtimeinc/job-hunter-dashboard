import { useEffect, useState } from 'react';
import { format, isValid } from 'date-fns';
import type { Job, PanelJob } from '@jobhunt/shared';
import { IconRestore, IconStar, IconX } from './Icons.js';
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
  /** Renders the hide button; confirming calls this. */
  onHide?: (job: { id: string; title: string }) => Promise<void> | void;
  /** Renders the restore button (hidden tab); confirming calls this.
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
    title: 'Hide this job?',
    note: (t: string) => `“${t}” will disappear from the dashboard panels and counts.`,
    confirm: 'Hide',
    confirmInProgress: 'Hiding…',
    cancel: 'Keep',
    confirmClass: 'btn-danger',
  },
  restore: {
    title: 'Restore this job?',
    note: (t: string) => `“${t}” will reappear on the dashboard where it belongs.`,
    confirm: 'Restore',
    confirmInProgress: 'Restoring…',
    cancel: 'Cancel',
    confirmClass: 'btn-primary',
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
    <article className="tick-panel relative flex h-full flex-col overflow-hidden rounded-md border border-hairline bg-surface transition-colors motion-reduce:transition-none hover:border-hairline-hot hover:bg-surface-hot">
      {/* Front layer — the job content. Slides left while confirming. */}
      <div
        aria-hidden={confirming}
        className={`flex h-full flex-col gap-2.5 p-4 transition-transform duration-300 ease-out motion-reduce:transition-none ${
          confirming ? '-translate-x-full' : 'translate-x-0'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold leading-snug text-ink">
            <a
              href={applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-accent hover:underline"
            >
              {job.title}
            </a>
          </h3>
          {showFitScore && (
            <span
              className="inline-flex shrink-0 items-baseline gap-1 rounded border border-hairline-strong px-1.5 py-0.5"
              title="Mechanical fit score over the harvest criteria"
            >
              <span className="font-mono text-sm font-semibold tabular-nums leading-none text-ink">
                {job.fitScore}
              </span>
              <span className="font-mono text-xs uppercase leading-none text-mist">fit</span>
            </span>
          )}
          {action && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              aria-label={`${action.title.replace('?', '')} — ${job.title}`}
              title={action === ACTIONS.restore ? 'Restore this job to the dashboard' : 'Hide this job from the dashboard'}
              className={`shrink-0 rounded p-1 leading-none transition-colors motion-reduce:transition-none hover:bg-surface-2 ${
                action === ACTIONS.restore ? 'text-ok hover:text-ink' : 'text-mist hover:text-ink'
              }`}
            >
              {action === ACTIONS.restore ? <IconRestore /> : <IconX />}
            </button>
          )}
        </div>

        <div className="text-[13px] font-medium text-ink-dim">{job.company}</div>

        <div className="flex flex-wrap items-center gap-1.5">
          <WorkModeBadge mode={job.workMode} />
          {job.location && (
            <span className="chip max-w-[220px]">
              {job.location}
            </span>
          )}
          {job.seniority && <span className="chip text-mist">{job.seniority}</span>}
          {job.isTargetCompany && (
            <span className="chip border-ok/60 text-ok" title="Watchlist employer">
              <IconStar className="h-3 w-3" /> WA employer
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
          <span className="font-mono text-xs uppercase tracking-[0.06em] text-mist">
            {SOURCE_LABELS[job.source] ?? job.source}
          </span>
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-hairline pt-2 font-mono text-xs text-mist">
          <span>
            Posted <TimeAgo value={job.postedAt} />
          </span>
          {/* Honest labels: a real closing date only exists when the source
            publishes one; otherwise this is a longest-posted row, never
            "expires soon". */}
          {job.reason === 'longest_posted' ? (
            <span
              className="uppercase tracking-[0.04em]"
              title="No closing date published — shown because it has been posted the longest"
            >
              longest posted
            </span>
          ) : closing ? (
            <span className="font-semibold uppercase tracking-[0.04em] text-alarm">
              closes {closing}
            </span>
          ) : job.reason === 'closing_soon' ? null : (
            <span className="uppercase tracking-[0.04em]">no close date</span>
          )}
          {isNew && (
            <span className="rounded border border-attn/70 px-1 font-semibold uppercase text-attn">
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
          className={`absolute inset-0 flex flex-col justify-center gap-2 bg-surface-2 p-4 transition-transform duration-300 ease-out motion-reduce:transition-none ${
            confirming ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <p className="text-sm font-semibold text-ink">{action.title}</p>
          <p className="text-xs text-mist">{action.note(job.title)}</p>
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
