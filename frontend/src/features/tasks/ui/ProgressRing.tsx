/**
 * @file ProgressRing.tsx
 * @description A small progress ring: a quiet track and a coral arc that starts at the top, with an optional label in the middle ("2/5"). Sizes run from the 13 px subtask ring on a board card to the 52 px ring in the Today header.
 *
 * The arc grows with the motion tokens and holds still under reduced motion. The ring is decorative when it has no `label`; the caller then puts the numbers in text beside it.
 * Used by: the Today header, the subtasks of a task, the board cards.
 */
interface ProgressRingProps {
  done: number;
  total: number;
  /** Outer size in px. */
  size: number;
  /** Stroke width in px. */
  stroke: number;
  /** Text in the middle, drawn only from 36 px up. */
  label?: string | undefined;
  /** The accessible name when the ring stands alone. */
  title?: string | undefined;
  className?: string;
}

export function ProgressRing({ done, total, size, stroke, label, title, className = '' }: ProgressRingProps) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const share = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const center = size / 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={`flex-shrink-0 ${className}`}
      data-testid="progress-ring"
    >
      <circle cx={center} cy={center} r={radius} fill="none" stroke="var(--paper-3)" strokeWidth={stroke} />
      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke="var(--coral)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - share)}
        transform={`rotate(-90 ${center} ${center})`}
        style={{ transition: 'stroke-dashoffset var(--dur-base) var(--ease-out)' }}
      />
      {label && size >= 36 ? (
        <text x={center} y={center + size * 0.09} textAnchor="middle" fontSize={size * 0.25} fontWeight={700} fill="var(--ink)" fontFamily="inherit">
          {label}
        </text>
      ) : null}
    </svg>
  );
}
