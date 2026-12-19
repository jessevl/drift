/**
 * @file EditorHost.tsx
 * @description The host of the editors: the photo editor (Quick Look's edit mode, a lazy chunk that loads its own pixels and is never loaded until a photo is edited), and the text editor of the file view, whose source is resolved once and kept. Keeping the first source matters: a version saved by someone else while the editor is open must surface as a conflict at save time, not reload the text under the person's hands.
 *
 * Used by: the file view (FileViewerFrame, text) and Quick Look (photos).
 */
import { Suspense, useState } from 'react';
import { PhotoEditorLazy } from './photoEditorChunk';
import { useFileSource, type FileSource } from '../preview/useFileSource';
import { ViewerLoading, ViewerMessage } from '../preview/viewers/shared';
import type { Item } from '../types';
import { TextEditor } from './TextEditor';
import type { EditorKind } from './editable';
import type { SavedPhoto } from './photo/session';

interface EditorHostProps {
  item: Item;
  kind: EditorKind;
  /** Leaves the editor; the photo editor passes the new version after a save or a revert. */
  onClose: (saved?: SavedPhoto) => void;
}

export function EditorHost({ item, kind, onClose }: EditorHostProps) {
  if (kind === 'image') {
    return (
      <Suspense fallback={<ViewerLoading />}>
        <PhotoEditorLazy item={item} onClose={onClose} />
      </Suspense>
    );
  }
  return <TextEditorHost item={item} />;
}

/** The text editor keeps the first source it resolved. */
function TextEditorHost({ item }: { item: Item }) {
  const state = useFileSource(item);
  const [frozen, setFrozen] = useState<FileSource | null>(null);
  if (state.status === 'ready' && frozen === null) setFrozen(state.source);
  if (frozen === null) {
    return state.status === 'error' ? <ViewerMessage>This file isn’t available right now.</ViewerMessage> : <ViewerLoading />;
  }
  return <TextEditor item={item} source={frozen} />;
}
