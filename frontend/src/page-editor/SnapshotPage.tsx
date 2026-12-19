/**
 * @file SnapshotPage.tsx
 * @description A version of a page drawn read-only by the page (PageSurface with `readOnly`): the blocks as the page draws
 * them, columns included, with none of the editing chrome, nothing saved and no outline published. The version's blocks keep their
 * `data-yoopta-block-id`, so the snapshot view marks the ones that differ from the current page and the scrubber scrolls to them.
 * Used by: features/pages/versions/SnapshotView (lazily).
 */
import { PageSurface } from './PageSurface';
import type { BlockMap } from './adapter';

const ignore = () => undefined;

export function SnapshotPage({ itemId, doc }: { itemId: string; doc: BlockMap }) {
  return <PageSurface itemId={itemId} initial={doc} stored={null} onSave={ignore} registerRemote={ignore} readOnly />;
}
