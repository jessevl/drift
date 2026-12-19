/**
 * @file patterns.ts
 * @description The non-color cues of chart series: pattern tiles, the fill that paints a palette entry, and line marker shapes.
 * Used by: the chart definitions and the chart figure.
 */

export const SIZE = 8;

/** How many series colors there are: the ten hues' strokes in a fixed order (styles/charts.css). */
export const SERIES_COUNT = 10;

/** The strokes of each pattern in an 8 by 8 tile; the first is solid. */
export const TILES: (string | null)[] = [null, 'M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4', 'M2,2 h0.01 M6,6 h0.01', 'M0,2 h8 M0,6 h8', 'M-2,6 l4,4 M0,0 l8,8 M6,-2 l4,4', 'M0,4 h8 M4,0 v8', 'M2,0 v8 M6,0 v8', 'M1,1 h2 v2 h-2z M5,5 h2 v2 h-2z', 'M0,0 l8,8 M0,8 l8,-8', 'M0,2 l8,0 M0,6 l8,0 M4,0 l0,8'];

/** The id of the fill that paints palette entry `index` (with its pattern when patterns are on). */
export const fillOf = (uid: string, index: number, patterns: boolean): string => (patterns && index % SERIES_COUNT > 0 ? `url(#${uid}-p${index % SERIES_COUNT})` : `var(--chart-${(index % SERIES_COUNT) + 1})`);

/** The path of the marker of series `s` centered on (cx, cy): circle, square, diamond, triangle, then repeats. */
export function markerPath(s: number, cx: number, cy: number, r: number): string {
  const k = r + 0.5;
  switch (s % 4) {
    case 1:
      return `M${cx - k},${cy - k}h${2 * k}v${2 * k}h${-2 * k}z`;
    case 2:
      return `M${cx},${cy - k - 1}l${k + 1},${k + 1}l${-k - 1},${k + 1}l${-k - 1},${-k - 1}z`;
    case 3:
      return `M${cx},${cy - k - 1}l${k + 1},${2 * k + 1}h${-2 * k - 2}z`;
    default:
      return `M${cx - r},${cy}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0z`;
  }
}
