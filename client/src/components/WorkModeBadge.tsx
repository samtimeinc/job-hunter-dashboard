import type { WorkMode } from '@jobhunt/shared';

interface Props {
  mode: WorkMode;
}

const LABELS: Record<WorkMode, string> = {
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'onsite',
  unknown: '—',
};

/** Work mode is metadata, not a status — one neutral treatment for all
 *  modes; hue stays reserved for urgency/attention semantics. */
export function WorkModeBadge({ mode }: Props) {
  return (
    <span className={`chip ${mode === 'unknown' ? 'text-mist' : ''}`}>{LABELS[mode]}</span>
  );
}
