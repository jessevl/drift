/**
 * @file CardCover.tsx
 * @description The cover of a card: the first image of an attachment field, or the cover of the page a page field links to (its image, or its wave colors as a soft gradient). Cropped or fitted; a grey placeholder while it loads or when there is none.
 * Used by: the gallery and kanban views.
 */
import { useEffect, useState } from 'react';
import { Image as ImageIcon } from '@/items/icons/lucide';
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { DEFAULT_WAVES, parseCover, wavePalette, type Cover } from '@/items/cover';
import { useItemsStore } from '@/stores/itemsStore';
import { ASSET_PREFIX, resolveAssetUrl } from '@/sync/uploadQueue';
import { coverOf } from './cards';

/** What a cover shows: an image by its blob hash (with a name for its alt text), or a wave palette. */
type Shown = { kind: 'image'; sha: string; name: string } | { kind: 'waves'; value: string } | null;

const SHA = /^[0-9a-f]{64}$/;

/** The linked page of a page cell (its first id). */
function pageIdOf(value: unknown): string {
  if (typeof value === 'string') return value;
  return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : '';
}

function fromPageCover(cover: Cover | null): Shown {
  if (!cover) return null;
  if (cover.kind === 'waves') return cover;
  const sha = cover.src.startsWith(ASSET_PREFIX) ? cover.src.slice(ASSET_PREFIX.length) : '';
  return SHA.test(sha) ? { kind: 'image', sha, name: '' } : null;
}

/** Loads a blob's medium variant, trying again a few times: a file added a moment ago may not be readable until the server has saved the row that holds it. */
function useBlobUrl(sha: string | undefined): string | null {
  const [loaded, setLoaded] = useState<{ sha: string; url: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (attempt: number) => {
      if (!sha) return;
      void resolveAssetUrl(sha, 'm').then((u) => {
        if (!live) return;
        if (u || attempt >= 6) setLoaded({ sha, url: u });
        else timer = setTimeout(() => load(attempt + 1), 1000 * (attempt + 1));
      });
    };
    load(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [sha]);
  return loaded && loaded.sha === sha ? loaded.url : null;
}

export function CardCover({ row, field, height, fit, testId = 'card-cover' }: { row: BaseRow; field: FieldDef; height: number; fit: 'crop' | 'fit'; testId?: string }) {
  const pageId = field.type === 'page' ? pageIdOf(cellOf(row, field)) : '';
  const page = useItemsStore((s) => (pageId ? s.byId[pageId] : undefined));
  const file = field.type === 'page' ? null : coverOf(row, field);
  const shown: Shown = field.type === 'page' ? (page && !page.deleted ? fromPageCover(parseCover(page.cover)) : null) : file ? { kind: 'image', sha: file.blob, name: file.name ?? '' } : null;
  const url = useBlobUrl(shown?.kind === 'image' ? shown.sha : undefined);
  const waves = shown?.kind === 'waves' ? (wavePalette(shown.value) ?? DEFAULT_WAVES) : null;
  return (
    <span
      style={{ height, ...(waves ? { background: `linear-gradient(160deg, ${waves.back}, ${waves.front})` } : {}) }}
      className="flex w-full flex-shrink-0 items-center justify-center overflow-hidden bg-[var(--paper-3)]"
      data-testid={testId}
    >
      {url && shown?.kind === 'image' ? <img src={url} alt={shown.name} loading="lazy" className={`h-full w-full ${fit === 'crop' ? 'object-cover' : 'object-contain'}`} /> : waves ? null : <ImageIcon className="h-6 w-6 text-[var(--ink-3)]" aria-hidden="true" />}
    </span>
  );
}
