/**
 * @file rewriteTarget.ts
 * @description What the AI menu rewrites: the chosen stretch of each text block (paragraphs, headings, list items, quotes, callouts, toggles), one part per block; pictures, tables, code and embeds are skipped and counted. The page editor reads it from its selection and puts the result back (page-editor/aiHost).
 * Used by: AiPagePanel, RewriteReview, openAiMenu, aiPageStore, the AI panel's ways in (menus/) and page-editor's AI host.
 */

/** One block's chosen stretch: `from` and `to` are character offsets of the block's text, which read `blockText` when asked. */
export interface RewritePart {
  blockId: string;
  type: string;
  from: number;
  to: number;
  text: string;
  blockText: string;
}

export interface RewriteTarget {
  parts: RewritePart[];
  /** Blocks in the selection that are not text (pictures, tables, code, embeds), left as they are. */
  skipped: number;
  /** The last block of the selection: a summary goes below it. */
  lastBlockId: string;
}

/** The most words one ask takes: Compass rewrites 600 and summarizes 1500 (compass/docs/api.md). */
export const REWRITE_WORDS = 600;
export const SUMMARIZE_WORDS = 1500;

export const wordsIn = (target: RewriteTarget): number => target.parts.reduce((n, part) => n + (part.text.match(/\S+/g)?.length ?? 0), 0);
