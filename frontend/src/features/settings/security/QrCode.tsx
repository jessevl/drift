/**
 * @file QrCode.tsx
 * @description A text as a QR code, drawn in the browser as an SVG from the app's own encoder (src/lib/qr), so a link code never goes to an image service. Dark modules on white in both themes, because scanners need that contrast, with the four-module quiet zone the standard asks for.
 * Used by: AddPhone.
 */
import { useMemo } from 'react';
import { encodeQr } from '@/lib/qr/encode';

const QUIET = 4;

interface QrCodeProps {
  text: string;
  label: string;
  /** Edge length in CSS pixels. */
  size?: number;
}

export function QrCode({ text, label, size = 220 }: QrCodeProps) {
  const matrix = useMemo(() => encodeQr(text), [text]);
  if (!matrix) return null;
  const edge = matrix.length + QUIET * 2;
  // One path of horizontal runs keeps the markup small (a version 7 code is under 40 modules of runs per row).
  const runs: string[] = [];
  matrix.forEach((row, y) => {
    let start = -1;
    for (let x = 0; x <= row.length; x++) {
      if (row[x] === true) {
        if (start < 0) start = x;
      } else if (start >= 0) {
        runs.push(`M${start + QUIET} ${y + QUIET}h${x - start}v1h${start - x}z`);
        start = -1;
      }
    }
  });
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="qr-code"
      width={size}
      height={size}
      viewBox={`0 0 ${edge} ${edge}`}
      shapeRendering="crispEdges"
      className="rounded-[var(--radius-thumb)]"
    >
      <rect width={edge} height={edge} fill="var(--color-white)" />
      <path d={runs.join('')} fill="var(--color-stone-950)" />
    </svg>
  );
}
