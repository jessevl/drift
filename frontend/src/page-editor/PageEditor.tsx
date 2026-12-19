/**
 * @file PageEditor.tsx
 * @description The page editor (one Slate editor for the whole page): loads the page's document through the
 * document hook (sync/useItemDocument: the device's store, drafts, saves and remote changes), with the
 * states around it (the loading lines, "Content not available offline", "Content may be incomplete", the error boundary for
 * damaged content), and mounts PageSurface on it; `readOnly` shows the page without editing it.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageEditor.tsx (the states and the remote hand-over).
 * Used by: PageBody (lazily).
 */
/* eslint-disable react-refresh/only-export-components -- the page editor is exported wrapped in its error boundary (hot reload falls back to a full reload) */
import { useCallback, useMemo, useRef } from 'react';
import { StatusBanner } from '@frameer/components';
import { withErrorBoundary } from '@frameer/components/common/ErrorBoundary';
import { baseName } from '@/items/registry';
import { EditorLines } from '@/items/ui/EditorLines';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemDocument, type DocumentState } from '@/sync/useItemDocument';
import { readPageDoc } from './pageDoc';
import { PageSurface } from './PageSurface';

type ReadyDocument = Extract<DocumentState, { status: 'ready' }>;

interface LoadedProps {
  itemId: string;
  document: ReadyDocument;
  onSave: (content: Record<string, unknown>) => void;
  registerRemote: (apply: ((doc: string) => void) | null) => void;
  readOnly: boolean;
}

function LoadedEditor({ itemId, document, onSave, registerRemote, readOnly }: LoadedProps) {
  const name = useItemsStore((state) => {
    const item = state.byId[itemId];
    return item ? baseName(item) : '';
  });
  // Damaged content throws here, which the error boundary reports. The name at load is the one compared.
  const opened = useMemo(() => {
    const read = readPageDoc(document.doc, name);
    return { initial: read.doc, stored: read.absorbed ? read.stored : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document.doc]);
  return (
    <>
      {document.mayBeIncomplete && (
        <StatusBanner
          variant="warning"
          title="Content may be incomplete"
          description="Only recent edits have reached this device. Connect to the internet to load the full page."
          className="mb-4"
        />
      )}
      <PageSurface itemId={itemId} initial={opened.initial} stored={opened.stored} onSave={onSave} registerRemote={registerRemote} readOnly={readOnly} />
    </>
  );
}

function PageEditorBase({ itemId, readOnly = false }: { itemId: string; readOnly?: boolean }) {
  // The surface registers how to apply a changed document once it exists; the hook calls it.
  const remoteRef = useRef<((doc: string) => void) | null>(null);
  const registerRemote = useCallback((apply: ((doc: string) => void) | null) => {
    remoteRef.current = apply;
  }, []);
  const { document, save } = useItemDocument(itemId, { onRemote: (doc) => remoteRef.current?.(doc) });

  if (document.status === 'loading') return <EditorLines />;
  if (document.status === 'unavailable') {
    return (
      <StatusBanner
        variant="offline"
        title="Content not available offline"
        description="This page's content has not been saved on this device yet. Connect to the internet to open it."
        className="my-4"
      />
    );
  }
  return <LoadedEditor key={itemId} itemId={itemId} document={document} onSave={save} registerRemote={registerRemote} readOnly={readOnly} />;
}

export const PageEditor = withErrorBoundary(PageEditorBase, { context: 'PageEditor' });
