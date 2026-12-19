/**
 * @file pasteInto.ts
 * @description Pastes the chosen groups of a copied edit onto one photo: opens it like the editor does (its base original and its own recipe), merges, renders the full size in the worker and saves a new version. A photo whose recipe would not change is left alone.
 * Used by: the paste queue (photoPasteStore), as a lazy chunk.
 */
import { pasteRecipe, type PasteGroup, type Recipe } from '../engine/recipe';
import { RenderClient } from '../engine/renderClient';
import { openSession, saveSession } from '../session';

let client: RenderClient | null = null;
let active = 0;
let idle: ReturnType<typeof setTimeout> | null = null;

/** How long the render worker waits for the next photo of the queue before it is shut down (nothing runs while idle). */
const WORKER_IDLE_MS = 3000;

export async function pasteInto(id: string, copied: Recipe, groups: PasteGroup[]): Promise<void> {
  if (idle) clearTimeout(idle);
  idle = null;
  active += 1;
  try {
    const session = await openSession(id);
    try {
      const next = pasteRecipe(session.recipe, copied, groups);
      if (JSON.stringify(next) === JSON.stringify(session.recipe)) return;
      client ??= new RenderClient();
      await saveSession(session, next, client);
    } finally {
      session.bitmap.close();
    }
  } finally {
    active -= 1;
    if (active === 0 && client) {
      idle = setTimeout(() => {
        client?.dispose();
        client = null;
        idle = null;
      }, WORKER_IDLE_MS);
    }
  }
}
