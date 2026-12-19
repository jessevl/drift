/**
 * @file PhotoEditor.tsx
 * @description Edit mode of Quick Look (a lazy chunk): the photo stays where it was on the dark ground, Quick Look's header becomes a slim bar (Cancel, undo and redo, compare, Revert, Done) and the info panel becomes the edit panel; the photo pans and zooms like Quick Look's (pinch, Ctrl/⌘ + wheel, +, −, 0, Esc back to fit): a rail of the eight tools, always in view, beside the chosen tool's controls. On phones the tools sit in a sheet under the photo with tabs at its foot. It opens the photo's base original with its recipe, previews every change on the GPU, and Done saves a full-size render as a new version carrying the recipe, so reopening puts every slider back. Leaving gives the new version back to Quick Look. Everything it holds (the decoded original, the GPU context, the render worker) is released when it closes.
 * Used by: EditorHost (Quick Look's Edit button and E).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { restoreVersion } from '@/api/versionsApi';
import { addUndoToast } from '@/items/actions/toastUndo';
import { versionsChanged } from '@/items/versions/syncFileItem';
import { usePhoneWidth } from '@frameer/components/ui/FloatingSurface';
import { usePhotoEditStore } from '@/stores/photoEditStore';
import { useItemMeta } from '@/items/quicklook/useItemFacts';
import type { Item } from '../../types';
import { ViewerMessage } from '../../preview/viewers/shared';
import { clampZoom, ZOOM_STEP } from '../../preview/zoom';
import { CropOverlay } from './CropOverlay';
import { EditorTopBar } from './EditorTopBar';
import { cameraFacts } from './hints';
import { PhotoStage, type CompareMode } from './PhotoStage';
import { Kbd } from './controls';
import { outputMime } from './engine/exportRender';
import { frameOf, turnedSize } from './engine/geometry';
import { LocalOverlay } from './LocalOverlay';
import { removeSpot, useLocalTools } from './localTools';
import { DEFAULT_PASTE_GROUPS, pasteRecipe, readRecipe, type Recipe } from './engine/recipe';
import { RenderClient } from './engine/renderClient';
import { RecipeTooLarge, openSession, revertSession, saveSession, type PhotoSession, type SavedPhoto } from './session';
import { ShortcutsOverlay } from './ShortcutsOverlay';
import { StagePlaceholder } from './StagePlaceholder';
import { TARGET_OFF, type TargetState } from './tactile/targetMath';
import { TargetOverlay } from './TargetOverlay';
import { PHOTO_TOOLS, TOOLS, toolEdited, type ToolId } from './toolList';
import { ToolPanel } from './ToolPanel';
import { ToolRail } from './ToolRail';
import { useEditorKeys } from './useEditorKeys';
import { useHistory } from './useHistory';
import { usePickers } from './usePickers';
import { usePreview } from './usePreview';

interface PhotoEditorProps {
  item: Item;
  /** Leaves edit mode; after a save or a revert, with the photo's new version. */
  onClose: (saved?: SavedPhoto) => void;
}

export default function PhotoEditor({ item, onClose }: PhotoEditorProps) {
  const [session, setSession] = useState<PhotoSession | null>(null);
  const [failed, setFailed] = useState(false);
  const history = useHistory<Recipe>(readRecipe({}));
  const { reset } = history;
  const recipe = history.value;
  const phone = usePhoneWidth();
  const [mode, setMode] = useState<CompareMode>('edited');
  const [hold, setHold] = useState(false);
  const [clipping, setClipping] = useState(false);
  const [picking, setPicking] = useState(false);
  // The colour mixer's targeted adjustment: a drag on the photo changes the colour under the pointer.
  const [target, setTarget] = useState<TargetState>(TARGET_OFF);
  const [tool, setTool] = useState<ToolId>('light');
  const [previewing, setPreviewing] = useState<Recipe | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [help, setHelp] = useState(false);
  // The stage's zoom (1 is fit), shared by its gestures, the zoom pill and the keys.
  const [zoom, setZoom] = useState(1);
  const client = useRef<RenderClient | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const meta = useItemMeta(item);
  const tools = useLocalTools();

  useEffect(() => {
    const abort = new AbortController();
    openSession(item.id, abort.signal).then(
      (s) => {
        // Closed while it was opening: nobody will hold this decoded original, so free it here.
        if (abort.signal.aborted) return s.bitmap.close();
        setSession(s);
        reset(s.recipe);
      },
      () => !abort.signal.aborted && setFailed(true),
    );
    client.current = new RenderClient();
    return () => {
      abort.abort();
      client.current?.dispose();
      client.current = null;
    };
  }, [item.id, reset]);
  useEffect(() => () => session?.bitmap.close(), [session]);
  // The keys go to the editor from the start.
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  const onPhoto = PHOTO_TOOLS.has(tool) ? tool : null;
  const cropping = onPhoto === 'crop';
  const shownMask = tools.overlay && onPhoto === 'masks' && tools.selection.mask !== null && tools.selection.mask < recipe.masks.length ? tools.selection.mask : -1;
  // Pointing at a look or a preset shows it; nothing is chosen until it is clicked.
  const view = previewing ?? recipe;
  const compare = onPhoto ? 'edited' : mode;
  const preview = usePreview(session, view, { before: compare !== 'edited' || hold, clipping, uncropped: cropping, layout: `${compare}:${phone}`, overlay: shownMask, interactive: history.dragging });
  const dirty = session !== null && JSON.stringify(recipe) !== JSON.stringify(session.recipe);

  const change = useCallback((next: Recipe, transient = false) => history.set(next, transient), [history]);
  const pickers = usePickers({ session, recipe, shown: view, cropping, change, canvas: preview.after, tools });
  const choose = useCallback((id: ToolId) => {
    setTool(id);
    setPreviewing(null);
    setTarget((t) => (t.on ? { ...t, on: false } : t));
  }, []);
  const close = useCallback(() => (dirty ? setConfirming(true) : onClose()), [dirty, onClose]);

  const done = async () => {
    if (!session || !client.current) return;
    setSaving(0);
    try {
      const result = await saveSession(session, recipe, client.current, (d) => setSaving(d));
      if (result.status === 'unchanged') return onClose();
      const renamed = result.saved.name !== session.info.name;
      toastSuccess(renamed ? `Saved as a new version, now ${result.saved.name}` : 'Saved as a new version');
      onClose({ ...result.saved, mime: outputMime(session.info.base.mime) });
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (error instanceof RecipeTooLarge) toastError('This edit has too many brush strokes to save. Remove some and try again.');
      else toastError(status === 409 ? 'This photo was changed since you opened it. Cancel and try again.' : 'The photo could not be saved');
      setSaving(null);
    }
  };
  const revert = async () => {
    if (!session) return;
    setSaving(0);
    try {
      const edited = session.info.version;
      const saved = await revertSession(session);
      // Reverting adds a version, so the edit is still there to bring back.
      addUndoToast({
        message: 'Back to the original',
        undo: () =>
          void restoreVersion(item.id, edited).then(
            (versions) => {
              versionsChanged(item.id, versions);
              toastSuccess('Edits are back');
            },
            () => toastError('Could not bring the edits back'),
          ),
      });
      onClose({ ...saved, mime: session.info.base.mime });
    } catch {
      toastError('The original could not be restored');
      setSaving(null);
    }
  };

  const keys = useEditorKeys(
    useMemo(() => {
      // C, H and M open their tool, or go back to Light when it is open.
      const toggleTool = (id: ToolId) => choose(tool === id ? 'light' : id);
      return {
        hold: setHold,
        sideBySide: () => setMode((m) => (m === 'side' ? 'edited' : 'side')),
        split: () => setMode((m) => (m === 'split' ? 'edited' : 'split')),
        clipping: () => setClipping((c) => !c),
        tool: (i: number) => {
          const t = TOOLS[i];
          if (t) choose(t.id);
        },
        crop: () => toggleTool('crop'),
        heal: () => toggleTool('heal'),
        masks: () => toggleTool('masks'),
        help: () => setHelp((h) => !h),
        overlay: () => tools.setOverlay((o) => !o),
        remove: () => {
          const spot = tools.selection.spot;
          if (onPhoto !== 'heal' || spot === null) return;
          change(removeSpot(recipe, spot));
          tools.setSelection({ ...tools.selection, spot: null });
        },
        undo: history.undo,
        redo: history.redo,
        copy: () => {
          usePhotoEditStore.getState().copy(recipe);
          toastSuccess('Edits copied');
        },
        paste: () => {
          const copied = usePhotoEditStore.getState().copied;
          if (copied) change(pasteRecipe(recipe, copied, DEFAULT_PASTE_GROUPS));
        },
        zoom: (step: 1 | -1 | 0) => setZoom((z) => (step === 0 ? 1 : clampZoom(z + step * ZOOM_STEP))),
        escape: () => {
          if (help) setHelp(false);
          else if (picking) setPicking(false);
          else if (target.on) setTarget({ ...target, on: false });
          else if (tools.pickingColor) tools.setPickingColor(false);
          else if (confirming) setConfirming(false);
          else if (zoom > 1) setZoom(1);
          else close();
        },
      };
    }, [tool, choose, history.undo, history.redo, recipe, change, picking, target, confirming, close, tools, onPhoto, help, zoom]),
  );

  if (failed) return <ViewerMessage>This photo can’t be opened for editing.</ViewerMessage>;
  const turned: [number, number] = session ? turnedSize(recipe.geometry, session.bitmap.width, session.bitmap.height) : [1, 1];
  const overlay = cropping ? (
    <CropOverlay crop={recipe.geometry.crop} ratio={recipe.geometry.ratio} turned={turned} onChange={(crop, transient) => change({ ...recipe, geometry: { ...recipe.geometry, crop } }, transient)} onCommit={history.commit} />
  ) : session && (onPhoto === 'heal' || onPhoto === 'masks') ? (
    <LocalOverlay tool={onPhoto} recipe={recipe} onChange={change} onCommit={history.commit} tools={tools} frame={frameOf(recipe.geometry, session.proxy.w, session.proxy.h)} proxy={session.proxy} onPickColor={pickers.pickColor} />
  ) : session && tool === 'color' && target.on ? (
    <TargetOverlay session={session} recipe={recipe} prop={target.prop} onChange={change} onCommit={history.commit} onBand={(band) => setTarget((t) => ({ ...t, band }))} />
  ) : undefined;
  const stage = session ? (
    <div
      className={`flex min-h-0 min-w-0 flex-1 flex-col ${picking ? 'cursor-crosshair' : ''}`}
      onClick={(e) => {
        if (picking && pickers.pickNeutral(e.clientX, e.clientY)) setPicking(false);
      }}
    >
      <PhotoStage after={preview.after} before={preview.before} size={preview.size} mode={phone ? 'edited' : compare} showOriginal={hold} name={item.name} overlay={overlay} padding={phone ? 10 : 24} zoom={zoom} onZoomChange={setZoom} />
      {!phone ? (
        <p className="m-0 pb-3 text-center text-[12px] text-[var(--ink-2)]">
          Hold <Kbd>\</Kbd> for the original · <Kbd>?</Kbd> all shortcuts · double-click a control to reset it
        </p>
      ) : null}
    </div>
  ) : (
    <StagePlaceholder item={item} />
  );
  const panel = {
    tool,
    session,
    recipe,
    onChange: change,
    onCommit: history.commit,
    onPreview: setPreviewing,
    onAutoWhiteBalance: pickers.autoWb,
    onAutoTone: pickers.autoLight,
    picking,
    onPick: () => {
      setPicking((p) => !p);
      setTarget((t) => ({ ...t, on: false }));
    },
    target,
    onTarget: (next: TargetState) => {
      setTarget(next);
      if (next.on) setPicking(false);
    },
    tools,
    histogram: preview.histogram,
    facts: cameraFacts(meta),
    clipping,
    onClipping: () => setClipping((c) => !c),
    phone,
  };
  const edited = (id: ToolId) => toolEdited(id, recipe);

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="region"
      aria-label={`Editing ${item.name}`}
      // Edit mode is dark in both themes: the photo is judged against a neutral surround.
      className="dark relative flex min-h-0 w-full flex-1 flex-col text-sm text-[var(--ink)] outline-none"
      data-testid="photo-editor"
      onKeyDown={keys.onKeyDown}
      onKeyUp={keys.onKeyUp}
    >
      <EditorTopBar
        phone={phone}
        name={session?.info.name ?? item.name}
        edited={dirty || session?.info.edit != null}
        mode={mode}
        onMode={setMode}
        compareOff={onPhoto !== null}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={history.undo}
        onRedo={history.redo}
        holding={hold}
        onHold={setHold}
        onCancel={close}
        confirming={confirming}
        onKeepEditing={() => setConfirming(false)}
        onDiscard={() => onClose()}
        canRevert={session?.info.edit != null}
        onRevert={() => void revert()}
        canSave={dirty}
        saving={saving}
        onDone={() => void done()}
        onHelp={() => setHelp(true)}
      />
      {phone ? (
        <>
          {stage}
          <section aria-label="Edit tools" className="flex max-h-[52dvh] min-h-[220px] flex-none flex-col overflow-hidden rounded-t-[22px] bg-[var(--paper)] pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-float)]">
            <ToolPanel {...panel} />
            <div className="flex-none border-t border-[var(--line)] pb-1.5">
              <ToolRail active={tool} onSelect={choose} edited={edited} phone />
            </div>
          </section>
        </>
      ) : (
        <div className="flex min-h-0 flex-1">
          {stage}
          <aside aria-label="Edit panel" className="m-3.5 ml-0 flex w-[396px] flex-none overflow-hidden rounded-[20px] bg-[var(--paper)] shadow-[var(--shadow-float)]">
            <ToolRail active={tool} onSelect={choose} edited={edited} />
            <ToolPanel {...panel} />
          </aside>
        </div>
      )}
      {help ? <ShortcutsOverlay onClose={() => setHelp(false)} /> : null}
    </div>
  );
}
