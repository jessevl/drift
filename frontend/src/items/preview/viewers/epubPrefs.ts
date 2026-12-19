/**
 * @file epubPrefs.ts
 * @description What the EPUB reader remembers in this browser: the reading mode and text size (shared by all books) and the position in each book (a CFI, keyed by the file's hash). Not synced; storage that is blocked or full is ignored.
 * Used by: EpubViewer.
 */

export type ReadingMode = 'paginated' | 'scrolled';

/** The three text sizes, as percentages of the book's own size. */
export const FONT_SIZES = [90, 110, 135] as const;

export interface EpubPrefs {
  mode: ReadingMode;
  /** Index into FONT_SIZES. */
  fontStep: number;
}

const PREFS_KEY = 'drift-epub-prefs';

export const epubPositionKey = (sha: string): string => `drift-epub-position:${sha}`;

export function readEpubPrefs(): EpubPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<EpubPrefs>;
    return {
      mode: raw.mode === 'scrolled' ? 'scrolled' : 'paginated',
      fontStep: typeof raw.fontStep === 'number' && raw.fontStep >= 0 && raw.fontStep < FONT_SIZES.length ? Math.floor(raw.fontStep) : 1,
    };
  } catch {
    return { mode: 'paginated', fontStep: 1 };
  }
}

export function writeEpubPrefs(prefs: EpubPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage is blocked or full: the choice lasts until the page closes.
  }
}

export function readPosition(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePosition(key: string, cfi: string): void {
  try {
    localStorage.setItem(key, cfi);
  } catch {
    // See writeEpubPrefs.
  }
}
