import { formatDistanceToNow, isValid } from 'date-fns';

interface Props {
  value: string | null | undefined;
}

/** "3 days ago" style label; renders "—" for unknown dates. */
export function TimeAgo({ value }: Props) {
  if (!value) return <span className="text-mist">—</span>;
  const date = new Date(value);
  if (!isValid(date)) return <span className="text-mist">—</span>;
  return (
    <span className="text-mist" title={date.toLocaleString()}>
      {formatDistanceToNow(date, { addSuffix: true })}
    </span>
  );
}
