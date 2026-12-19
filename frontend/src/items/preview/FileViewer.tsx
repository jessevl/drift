/**
 * @file FileViewer.tsx
 * @description Shows a file with the viewer the preview registry picks for it, in compact or full mode: resolves the file's source, loads the viewer's chunk, and falls back to the generic card (name, size, Download) for formats nothing renders. Also the registry `Preview` and `Embed` slots of the file type; the full view is Quick Look.
 * Used by: the side panel (compact), Quick Look (full).
 */
import { Suspense, useState } from 'react';
import { parseLinkedId } from '@/items/linked/linkedItem';
import type { Item } from '@/items/types';
import { useItemById } from '@/items/useItemById';
import { Eye, Pencil } from '@/items/icons/lucide';
import { OfficeButton } from '../office/OfficeButton';
import { opensInOfficeEditor } from '../office/officeSupport';
import { EditorHost } from '../edit/EditorHost';
import { editorKindOf } from '../edit/editable';
import { ItemCard } from './ItemCard';
import { LinkedUnavailable } from './LinkedUnavailable';
import { ThumbStandIn } from './ThumbStandIn';
import { ViewerStalled } from './ViewerStalled';
import { viewerFor, type ViewerLayout, type ViewerMode } from './registry';
import { linkedUnavailableNoun, viewerIdFor } from './viewerIds';
import { useFileSource } from './useFileSource';
import { ViewerLoading, ViewerMessage } from './viewers/shared';

interface FileViewerProps {
  item: Item;
  mode: ViewerMode;
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
}

const noop = () => undefined;


export function FileViewer({ item, mode, zoom = 1, onZoomChange = noop }: FileViewerProps) {
  const def = viewerFor(item);
  // A linked file is no item to the server: the viewers that ask it about the item by id cannot read one.
  const viewer = viewerIdFor(item);
  if (viewer && linkedUnavailableNoun(viewer) && parseLinkedId(item.id)) return <LinkedUnavailable item={item} viewer={viewer} />;
  if (!def) return <ItemCard item={item} large={mode === 'full'} />;
  return <ResolvedViewer item={item} mode={mode} zoom={zoom} onZoomChange={onZoomChange} Viewer={def.Viewer} />;
}

function ResolvedViewer({ item, mode, zoom, onZoomChange, Viewer }: Required<FileViewerProps> & { Viewer: NonNullable<ReturnType<typeof viewerFor>>['Viewer'] }) {
  const state = useFileSource(item);
  // A photo shows its thumbnail where the sharp picture will be, while the lookup and the viewer's chunk are on their way.
  const stand = mode === 'full' && viewerFor(item)?.id === 'image' ? <ThumbStandIn item={item} /> : null;
  if (state.status === 'loading') return stand ? <div className="relative h-full w-full">{stand}</div> : <ViewerStalled item={item} mode={mode} />;
  if (state.status === 'error') return <ViewerMessage>This file isn’t available right now. It may still be uploading.</ViewerMessage>;
  return (
    <Suspense fallback={stand ? <div className="relative h-full w-full">{stand}</div> : <ViewerLoading />}>
      <Viewer item={item} source={state.source} mode={mode} zoom={zoom} onZoomChange={onZoomChange} />
    </Suspense>
  );
}

/** The registry's `Preview` slot for files: the compact viewer in the side panel. */
export function FilePreview({ itemId }: { itemId: string }) {
  const item = useItemById(itemId);
  return item ? <FileViewer key={`${item.id}:${item.currentVersion}`} item={item} mode="compact" /> : null;
}

/** The registry's `Embed` slot for files: the viewer in a page, at a fixed height. A PDF gets the full viewer so it can be read page by page in place; other files show their compact view. */
export function FileEmbed({ itemId }: { itemId: string }) {
  const item = useItemById(itemId);
  if (!item) return null;
  return (
    <div className="h-[28rem] overflow-hidden" data-testid="file-embed">
      <FileViewer key={`${item.id}:${item.currentVersion}`} item={item} mode={viewerFor(item)?.id === 'pdf' ? 'full' : 'compact'} />
    </div>
  );
}

/** The full viewer, or the editor for text. Photos are edited in Quick Look's edit mode, not here. */
function FrameContent({ item, zoom, onZoomChange, layout }: { item: Item; zoom: number; onZoomChange: (zoom: number) => void; layout: ViewerLayout }) {
  const [editingMarkdown, setEditingMarkdown] = useState(false);
  const editor = editorKindOf(item);
  const officeAction = opensInOfficeEditor(item);
  const isMarkdown = viewerIdFor(item) === 'markdown';

  // Markdown renders first; the toggle switches to the text editor and back. The editor is keyed by the file only.
  if (editor === 'text' && isMarkdown) {
    return (
      <>
        <div className="flex flex-none justify-end pb-2">
          <button
            type="button"
            aria-pressed={editingMarkdown}
            onClick={() => setEditingMarkdown((on) => !on)}
            className="flex h-9 items-center gap-2 rounded-full border border-white/25 px-3 text-sm font-medium text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            {editingMarkdown ? <Eye className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> : <Pencil className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />}
            {editingMarkdown ? 'Preview' : 'Edit'}
          </button>
        </div>
        <div className={PANE}>
          {editingMarkdown ? (
            <EditorHost key={item.id} item={item} kind="text" onClose={() => undefined} />
          ) : (
            <FileViewer key={`${item.id}:${item.currentVersion}`} item={item} mode="full" zoom={zoom} onZoomChange={onZoomChange} />
          )}
        </div>
      </>
    );
  }

  // Text opens straight in the editor. It is keyed by the file only: a new version from someone else must not reload it.
  if (editor === 'text') {
    return (
      <div className={PANE}>
        <EditorHost key={item.id} item={item} kind="text" onClose={() => undefined} />
      </div>
    );
  }
  return (
    <>
      {officeAction ? (
        <div className="flex flex-none justify-end pb-2">
          <OfficeButton item={item} />
        </div>
      ) : null}
      <div className={layout === 'fit' ? 'flex min-h-0 flex-1 items-center justify-center' : PANE}>
        <FileViewer key={`${item.id}:${item.currentVersion}`} item={item} mode="full" zoom={zoom} onZoomChange={onZoomChange} />
      </div>
    </>
  );
}

const PANE = 'min-h-0 flex-1 overflow-hidden rounded-[18px] border border-[var(--line)] bg-[var(--paper-2)] p-2';
/** Widest pane per layout: a text column, or a page. A `fit` file has no pane; it is as large as what fits. */
const MAX_WIDTH: Readonly<Record<ViewerLayout, string>> = { fit: '', reading: 'max-w-[860px]', wide: 'max-w-[1100px]', model: 'max-w-[1100px]' };

/** The full viewer, or the editor for text and editable images. Quick Look gives it the body's height; the pane around the viewer is as wide as the kind of file wants and centered, never the whole screen. */
export function FileViewerFrame({ item, zoom, onZoomChange }: { item: Item; zoom: number; onZoomChange: (zoom: number) => void }) {
  const def = viewerFor(item);
  const officeAction = opensInOfficeEditor(item);
  // Nothing renders this format: the card is the whole preview, with no pane around it.
  if (!def) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-3" data-testid="file-frame" data-layout="card">
        <ItemCard item={item} large />
        {officeAction ? <OfficeButton item={item} /> : null}
      </div>
    );
  }
  const layout = def.layout;
  // The frame's children are flex-1 rows: they need a column of the body's height, or a tall viewer (a PDF) grows past it and never scrolls.
  return (
    <div className={`mx-auto flex h-full min-h-0 w-full flex-col ${MAX_WIDTH[layout]}`} data-testid="file-frame" data-layout={layout}>
      <FrameContent item={item} zoom={zoom} onZoomChange={onZoomChange} layout={layout} />
    </div>
  );
}
