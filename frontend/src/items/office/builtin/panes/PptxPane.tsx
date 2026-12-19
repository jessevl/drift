/**
 * @file PptxPane.tsx
 * @description The BetterOffice slide editor in Drift's stage. The editor's own toolbar is off: Drift's tool row (PptxTools), a selected shape's pill (PptxShapePill) and right-click menu (PptxContextMenu) and the bar's Present button drive its command store instead, portalled into the slots the stage gives. The editor needs its text fonts handed in; they are the bundled metric-compatible faces, served from the own origin.
 *
 * On a desktop the slides are listed in Drift's section pane (PptxSlides) and the editor's strip hides. On a phone the slide takes the whole width and the slide strip runs under it (PptxPane.css), with buttons to move the current slide (SlideMoveButtons).
 *
 * Loaded on demand with the rest of the built-in editor; none of it is in the entry chunk.
 * Used by: BuiltinOfficeEditor.
 */
import { PptxEditor } from '@betteroffice/pptx-react';
import { resolveMetricCompatFace } from '@betteroffice/fonts';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { selfHostFonts } from '../fonts';
import { PptxContextMenu } from '../tools/PptxContextMenu';
import { PptxShapePill } from '../tools/PptxShapePill';
import { PptxSlides } from '../tools/PptxSlides';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { useOfficePaneStore } from '@/stores/officePaneStore';
import { useUIStore } from '@/stores/uiStore';
import { PptxTools, PresentButton } from '../tools/PptxTools';
import type { PaneProps } from './paneTypes';
import { SlideMoveButtons } from './SlideMoveButtons';
import './PptxPane.css';
import type { PptxStore } from '../boContract';

selfHostFonts();

const FAMILIES = ['Arial', 'Calibri', 'Cambria', 'Times New Roman', 'Courier New'] as const;

/** Regular and bold faces of the families decks mostly use. */
function bundledFonts() {
  return FAMILIES.flatMap((family) => [false, true].map((bold) => resolveMetricCompatFace(family, bold, false))).flatMap((face) => (face ? [{ face }] : []));
}

export function PptxPane({ bytes, fileName, readOnly, slots, onReady, onChange, onSaveRequest, onError }: PaneProps) {
  const source = useMemo(() => bytes.slice(), [bytes]);
  const fonts = useMemo(() => bundledFonts(), []);
  const rootRef = useRef<HTMLDivElement>(null);
  const [store, setStore] = useState<PptxStore | null>(null);
  const focusRef = useRef<() => void>(() => undefined);
  const refocus = useCallback(() => focusRef.current(), []);
  // On a desktop Drift's section pane is the slide pane (PptxSlides), so the editor's own strip hides (PptxPane.css);
  // More tools' Slide pane opens and collapses it. A phone keeps the strip under the slide.
  const isMobile = useIsMobile();
  const claimed = useOfficePaneStore((s) => s.pane !== null);
  const paneCollapsed = useUIStore((s) => s.paneCollapsed);
  const slidePane = useMemo(() => (isMobile ? undefined : { shown: !paneCollapsed, toggle: () => useUIStore.getState().togglePane() }), [isMobile, paneCollapsed]);
  const [notes, setNotes] = useState(true);
  const toggleNotes = useCallback(() => setNotes((on) => !on), []);
  const classes = ['drift-pptx', claimed && !isMobile ? 'drift-pptx--strip-out' : '', notes ? '' : 'drift-pptx--notes-out'].filter(Boolean).join(' ');
  return (
    <div ref={rootRef} className={classes}>
      <PptxEditor
        file={source}
        fonts={fonts}
        fileName={fileName}
        readOnly={readOnly}
        toolbar={null}
        downloadOnSave={false}
        onSaveRequest={() => {
          onSaveRequest();
          return false;
        }}
        onDocumentChange={(change) => onChange(change.version)}
        onError={onError}
        onReady={(api) => {
          setStore(api.commands);
          focusRef.current = () => api.focus();
          onReady({
            save: async () => {
              const version = await api.version();
              return { bytes: await api.save(), version };
            },
          });
        }}
      />
      <PptxSlides rootRef={rootRef} store={store} readOnly={readOnly} />
      {readOnly ? null : <SlideMoveButtons rootRef={rootRef} />}
      {readOnly ? null : <PptxShapePill store={store} refocus={refocus} />}
      {readOnly ? null : <PptxContextMenu rootRef={rootRef} store={store} />}
      {slots.tools && !readOnly ? createPortal(<PptxTools store={store} refocus={refocus} notes={notes} onNotes={toggleNotes} slidePane={slidePane} />, slots.tools) : null}
      {slots.bar ? createPortal(<PresentButton store={store} />, slots.bar) : null}
    </div>
  );
}
