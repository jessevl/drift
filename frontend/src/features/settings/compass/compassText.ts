/**
 * @file compassText.ts
 * @description The words of Settings › Compass: each AI feature's name (every one says AI or what it finds) and line, and the honest status of the background work ("212 of 230 photos read · the rest tonight", "All 54 pages, files and folders read"). Pure, so the words are tested.
 * Used by: CompassSettings.
 */
import type { CompassProgress, SwitchFeature } from '@/api/compassApi';

export const FEATURE_TEXT: Record<SwitchFeature, { name: string; line: string; unit: string }> = {
  pictures: { name: 'Find photos by what is in them', line: 'Search Photos for “beach” or “receipt”, in any language.', unit: 'photos' },
  meaning: { name: 'Search by meaning', line: 'Pages and files about what you typed, below the exact matches.', unit: 'pages, files and folders' },
  rewrite: { name: 'Rewrite with AI', line: 'Fixes, shortens, simplifies, changes the tone of or summarizes text you select in a page; you see the change first.', unit: '' },
  faces: { name: 'People and faces', line: 'Finds faces in photos. Switched on per workspace in Photos.', unit: '' },
};

/** The status of a feature's background work. */
export function progressLine(id: SwitchFeature, p: CompassProgress, night: { start: number; end: number }): string {
  const unit = FEATURE_TEXT[id].unit;
  if (!unit) return FEATURE_TEXT[id].line;
  if (p.total === 0) return `Nothing to read yet`;
  if (p.done >= p.total) return `All ${p.total.toLocaleString()} ${unit} read`;
  const pad = (h: number) => String(h).padStart(2, '0');
  return `${p.done.toLocaleString()} of ${p.total.toLocaleString()} ${unit} read · the rest from ${pad(night.start)}:30 tonight, or Catch up now`;
}

/** A function's name in words ("text/summary" is "Summaries"); one the page does not know keeps its own name. */
const FUNCTION_WORDS: Record<string, string> = {
  'embed/text': 'Search by meaning (reading)',
  'embed/image': 'Photos by what is in them',
  faces: 'Faces',
  'text/rewrite': 'Rewrite with AI',
  'text/summary': 'Summaries',
  speak: 'Reading aloud',
};

export function functionWords(name: string): string {
  return FUNCTION_WORDS[name] ?? name;
}

/** Seconds of compute in words: "40 s", "12 min", "2.5 h". */
export function computeWords(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

/** Milliseconds in words: "900 ms", "4.1 s". */
export function msWords(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** The share of requests that failed, in words ("1 failed", "none failed"). */
export function failedWords(total: { errors?: number; rejected?: number }): string {
  const failed = (total.errors ?? 0) + (total.rejected ?? 0);
  return failed === 0 ? 'none failed' : `${failed.toLocaleString()} failed`;
}
