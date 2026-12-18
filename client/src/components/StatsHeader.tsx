import type { StatsResponse } from '@jobhunt/shared';

interface Props {
  stats: StatsResponse | null;
  loading: boolean;
}

/** Source key → statusbar/legend label (mono, uppercase). */
const SOURCE_LABELS: Record<string, string> = {
  adzuna: 'Adzuna',
  'active-jobs-db': 'Active-Jobs',
  usajobs: 'USAJOBS',
  remotive: 'Remotive',
};

export interface SourceCount {
  key: string;
  label: string;
  count: number;
}

/** Real per-source breakdown, biggest first, capped at three for display. */
export function topSources(stats: StatsResponse): SourceCount[] {
  return Object.entries(stats.bySource)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key, n]) => ({ key, label: SOURCE_LABELS[key] ?? key, count: n }));
}

/** Segment + legend color for the i-th top source. */
export function sourceColor(index: number): string {
  return ['bg-accent', 'bg-attn', 'bg-mist'][index] ?? 'bg-mist';
}

/** Header strip showing the tank's headline counts as telemetry readouts. */
export function StatsHeader({ stats, loading }: Props) {
  if (loading || !stats) {
    return (
      <div className="grid grid-cols-3 gap-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-md border border-hairline bg-surface motion-reduce:animate-none"
          />
        ))}
      </div>
    );
  }

  const sources = topSources(stats);
  const totalFromSources = sources.reduce((sum, s) => sum + s.count, 0) || 1;

  const readouts = [
    {
      label: 'Open roles',
      value: stats.total,
      note: null,
      alert: false,
      extra: (
        <>
          <div className="mt-2 flex h-1 overflow-hidden rounded-sm" aria-hidden="true">
            {sources.map((s, i) => (
              <span
                key={s.key}
                className={sourceColor(i)}
                style={{ width: `${(s.count / totalFromSources) * 100}%` }}
              />
            ))}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs text-mist">
            {sources.map((s, i) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-[2px] ${sourceColor(i)}`}
                  aria-hidden="true"
                />
                {s.label.toLowerCase()} {s.count}
              </span>
            ))}
          </div>
        </>
      ),
    },
    {
      label: 'New since visit',
      value: stats.newSinceLastVisit,
      note: 'awaiting review',
      alert: stats.newSinceLastVisit > 0,
      extra: null,
    },
    {
      label: 'WA watchlist',
      value: stats.targetCompanyCount,
      note: 'employers tracked statewide',
      alert: false,
      extra: null,
    },
  ];

  return (
    <div className="grid grid-cols-3 gap-3">
      {readouts.map((r) => (
        <div key={r.label} className="tick-panel rounded-md border border-hairline bg-surface p-4">
          <span className="eyebrow">{r.label}</span>
          <div
            className={`mt-1 font-mono text-3xl font-semibold leading-tight tracking-tight tabular-nums ${
              r.alert ? 'text-attn' : 'text-ink'
            }`}
          >
            {r.value}
          </div>
          {r.extra}
          {r.note && <div className="mt-0.5 text-xs text-mist">{r.note}</div>}
        </div>
      ))}
    </div>
  );
}
