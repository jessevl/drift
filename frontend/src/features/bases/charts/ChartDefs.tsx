/**
 * @file ChartDefs.tsx
 * @description The SVG definitions that tell chart series apart without color: ten fill patterns (solid, stripes, dots, grid ...) painted over the series color, line markers of different shapes, and the area gradient. Colors are the `--chart-N` tokens, so light and dark follow the theme.
 * Used by: the chart figure.
 */

import { SERIES_COUNT, SIZE, TILES } from './patterns';



export function ChartDefs({ uid, patterns, gradient }: { uid: string; patterns: boolean; gradient: boolean }) {
  return (
    <defs>
      {patterns
        ? TILES.map((tile, i) =>
            tile === null ? null : (
              <pattern key={i} id={`${uid}-p${i}`} width={SIZE} height={SIZE} patternUnits="userSpaceOnUse">
                <rect width={SIZE} height={SIZE} style={{ fill: `var(--chart-${i + 1})` }} />
                <path d={tile} fill="none" strokeWidth="1.8" strokeLinecap="round" style={{ stroke: 'var(--paper)' }} strokeOpacity="0.6" />
              </pattern>
            ),
          )
        : null}
      {gradient
        ? Array.from({ length: SERIES_COUNT }, (_, i) => (
            <linearGradient key={i} id={`${uid}-g${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: `var(--chart-${i + 1})` }} stopOpacity="0.55" />
              <stop offset="1" style={{ stopColor: `var(--chart-${i + 1})` }} stopOpacity="0.03" />
            </linearGradient>
          ))
        : null}
    </defs>
  );
}
