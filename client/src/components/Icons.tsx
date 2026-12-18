import type { ReactNode } from 'react';

/** Monoline SVG icons (1.6px stroke, currentColor) — replace the unicode
 *  glyphs (⚙ 🧹 ↻ ✕ ↺ ★) that previously stood in for iconography. */
interface IconProps {
  className?: string;
}

function Svg({
  className,
  children,
  viewBox = '0 0 24 24',
}: IconProps & { children: ReactNode; viewBox?: string }) {
  return (
    <svg
      className={className ?? 'h-4 w-4 shrink-0'}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function IconGear({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
    </Svg>
  );
}

export function IconBroom({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M13.5 3.5 9 8" />
      <path d="m9 8 7 7" />
      <path d="M9 8 4.5 12.5c2.5 3 6.5 4.5 9.5 4L16 15c.7-2.5-.5-5.5-3-7z" />
      <path d="M7 14.5 5 20M10.5 15.8 9 20.5" />
    </Svg>
  );
}

export function IconRefresh({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 3.5V8h-4.5" />
    </Svg>
  );
}

export function IconRestore({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 12a8 8 0 1 0 2.34-5.66" />
      <path d="M4 3.5V8h4.5" />
    </Svg>
  );
}

export function IconX({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  );
}

export function IconStar({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z" />
    </Svg>
  );
}

export function IconPin({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 21s-6.5-5.4-6.5-10.2A6.5 6.5 0 0 1 12 4.3a6.5 6.5 0 0 1 6.5 6.5C18.5 15.6 12 21 12 21z" />
      <circle cx="12" cy="10.8" r="2.2" />
    </Svg>
  );
}

export function IconAlert({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 4 2.8 20h18.4z" />
      <path d="M12 10.2v4M12 16.8v.2" />
    </Svg>
  );
}
