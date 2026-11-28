import { useState } from 'react';
import { format, isValid } from 'date-fns';
import type { FitJob, PanelJob } from '@jobhunt/shared';
import { Salary } from './Salary.js';
import { TimeAgo } from './TimeAgo.js';
import { WorkModeBadge } from './WorkModeBadge.js';

type CardJob = (FitJob & { reason?: PanelJob['reason'] }) | PanelJob;

interface Props {
  job: CardJob;
  /** Show the mechanical fit score (best-fits panel only). */
  showFitScore?: boolean;
  /** When provided, renders the small ✕ hide button; the caller owns the
   *  confirmation dialog and the hide API call. */
  onHide?: (job: { id: string; title: string }) => Promise<void> | void;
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

export function JobCard({ job, showFitScore, onHide }: Props) {
  const closing = closesLabel(job.closesAt);
  const applyUrl = job.applyUrl ?? job.url;
  const isNew = !job.acknowledgedAt;
  const [hiding, setHiding] = useState(false);

  const handleHide = async () => {
    if (!onHide || hiding) return;
    setHiding(true);
    try {
      await onHide({ id: job.id, title: job.title });
    } finally {
      setHiding(false);
    }
  };

  return (
    <article className="flex h-full flex-col gap-2.5 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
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
            {(job as FitJob).fitScore}
          </span>
        )}
        {onHide && (
          <button
            type="button"
            onClick={handleHide}
            disabled={hiding}
            aria-label={`Hide ${job.title}`}
            title="Hide this job from the dashboard"
            className="shrink-0 rounded-full p-1 text-xs leading-none text-slate-300 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
          >
            ✕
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
        {job.seniority && (
          <span className="chip bg-sky-100 text-sky-800">{job.seniority}</span>
        )}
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
          <span className="font-medium text-slate-500" title="No closing date published — shown because it has been posted the longest">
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
    </article>
  );
}
