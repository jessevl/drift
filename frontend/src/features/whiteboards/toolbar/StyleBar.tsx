/**
 * @file StyleBar.tsx
 * @description The contextual style bar: a small toolbar that floats above the selection and appears only while something is selected. Six quick fills (ink and five of the ten hues; strokes for text, lines and drawings), a "More colors" panel with all ten hues for fill and stroke, stroke width, sketchy or clean, font for text, bring forward, link and delete, and a "More style and arrange" panel of drawn tiles (StylePanel). It is one tab stop.
 *
 * The bar follows the selection through the view values of the toolbar state (see styleBarPlacement). Every change goes through `applyStyle`, so it is one undo step and also becomes the style of the next shape.
 * Used by: WhiteboardToolbar.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Layers, Link2, MoreHorizontal, Palette, Trash2, Waves, Menu } from '@/items/icons/lucide';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { applyStyle, deleteSelection, linkSelection, moveLayer } from './editElements';
import { HUES } from '@frameer/lib/hues';
import { DEFAULT_STROKE, type Swatch } from './palette';
import { Chip, Divider, IconButton, MenuButton, MenuTrigger } from './parts';
import { ColorBody } from './StyleGroup';
import { StylePanel } from './StylePanel';
import { styleControls, type ColorControl, type OptionControl } from './styleControls';
import { placeStyleBar } from './styleBarPlacement';
import { focusCanvas as focusCanvasOf } from './toolActions';
import type { ToolbarState } from './toolbarState';
import { useRovingFocus } from './useRovingFocus';

interface StyleBarProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  dark: boolean;
}

/** The hues offered as quick swatches next to the ink; the rest are in "More colors". */
const QUICK_HUES = ['pink', 'purple', 'yellow', 'green', 'blue'] as const;

/** The ink as a fill (the fill palette has none: it starts with "No fill"). */
const INK: Swatch = { value: DEFAULT_STROKE, dark: '#e8e8e8', label: 'Default' };

/** The quick swatches of a color control: the default ink, then the quick hues. */
function quickSwatches(control: ColorControl): Swatch[] {
  const quick = new Set<string>(QUICK_HUES.map((name) => HUES.find((hue) => hue.name === name)?.label ?? ''));
  const ink = control.swatches.find((swatch) => swatch.value === DEFAULT_STROKE) ?? INK;
  return [ink, ...control.swatches.filter((swatch) => quick.has(swatch.label))];
}

function colorControl(controls: ReturnType<typeof styleControls>, id: string): ColorControl | undefined {
  const found = controls.find((control) => control.id === id);
  return found?.kind === 'color' ? found : undefined;
}

function optionControl(controls: ReturnType<typeof styleControls>, id: string): OptionControl | undefined {
  const found = controls.find((control) => control.id === id);
  return found?.kind === 'options' ? found : undefined;
}

/** A toggle in the bar: flat, with a soft ground while on (it is a style, not the current tool). */
function ToggleButton({ label, pressed, onClick }: { label: string; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      data-toolbar-item
      onClick={onClick}
      className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${pressed ? 'bg-[var(--paper-3)]' : 'hover:bg-[var(--hover)]'}`}
    >
      <Waves className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
    </button>
  );
}

function MoreStyle({ api, state, root }: Omit<StyleBarProps, 'dark'> & { root: () => Element | null }) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  return (
    <>
      <IconButton icon={MoreHorizontal} label="More style and arrange" pressed={anchor !== null} onClick={(button) => setAnchor(anchor ? null : anchorOf(button))} />
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label="Style and arrange" className="!max-h-[75vh] !w-[264px] !min-w-0 overflow-y-auto p-1">
          <StylePanel
            api={api}
            state={state}
            root={root}
            done={() => {
              setAnchor(null);
              focusCanvasOf(root());
            }}
          />
        </FloatingPanel>
      ) : null}
    </>
  );
}

export function StyleBar({ api, state, dark }: StyleBarProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(420);
  const focusCanvas = useCallback(() => focusCanvasOf(rootRef.current), []);
  const root = useCallback(() => rootRef.current, []);
  const roving = useRovingFocus(rootRef, focusCanvas);
  const controls = styleControls(state);
  const placement = placeStyleBar(state.selected, state.view, state.zoom, width);
  const shown = placement !== null && controls.length > 0;

  useLayoutEffect(() => {
    if (rootRef.current) setWidth(rootRef.current.offsetWidth);
  }, [shown, controls.length]);

  if (!shown || !placement) return null;

  const fill = colorControl(controls, 'fill');
  const stroke = colorControl(controls, 'stroke');
  const quick = fill ?? stroke;
  const kind = fill ? 'Fill' : 'Stroke';
  const strokeWidth = optionControl(controls, 'width');
  const roughness = optionControl(controls, 'sloppiness');
  const font = optionControl(controls, 'fontFamily');
  const sketchy = roughness !== undefined && typeof roughness.value === 'number' && roughness.value > 0;

  return (
    <div
      ref={rootRef}
      role="toolbar"
      aria-label="Shape style"
      onFocus={roving.onFocus}
      onKeyDown={roving.onKeyDown}
      data-testid="whiteboard-style-bar"
      style={{ left: placement.centerX, top: placement.top }}
      className="pointer-events-auto absolute z-10 flex h-11 -translate-x-1/2 items-center gap-1 rounded-[var(--radius-thumb)] border border-[var(--line-2)] bg-[var(--paper)] px-1.5 shadow-[var(--shadow-float)]"
    >
      {quick ? (
        <div role="group" aria-label={`${kind} color`} className="flex items-center gap-1.5 px-0.5">
          {quickSwatches(quick).map((swatch) => (
            <Chip
              key={swatch.value}
              shown={dark ? swatch.dark : swatch.value}
              label={`${kind} ${swatch.label === 'Default' ? 'Ink' : swatch.label}`}
              selected={!quick.mixed && quick.value === swatch.value}
              onClick={() => applyStyle(api, quick.apply(swatch.value))}
            />
          ))}
        </div>
      ) : null}
      {quick ? (
        <MenuButton label="More colors" face={<Palette className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />}>
          {() => (
            <div className="flex w-[260px] flex-col gap-2">
              {[fill, stroke].map((control) =>
                control ? (
                  <section key={control.id} className="flex flex-col gap-1">
                    <h3 className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{control.label}</h3>
                    <ColorBody control={control} dark={dark} api={api} />
                  </section>
                ) : null,
              )}
            </div>
          )}
        </MenuButton>
      ) : null}
      <Divider />
      {strokeWidth ? (
        <MenuTrigger
          label="Stroke width"
          face={<Menu className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />}
          entries={strokeWidth.options.map((option) => ({ id: String(option.value), label: option.label, checked: strokeWidth.value === option.value, onSelect: () => applyStyle(api, strokeWidth.apply(option.value)) }))}
          onChosen={focusCanvas}
        />
      ) : null}
      {roughness ? <ToggleButton label="Sketchy or clean" pressed={sketchy} onClick={() => applyStyle(api, roughness.apply(sketchy ? 0 : 1))} /> : null}
      {font ? (
        <MenuTrigger
          label="Font"
          face={<span aria-hidden="true" className="text-[15px] leading-none font-semibold">A</span>}
          entries={font.options.map((option) => ({ id: String(option.value), label: option.label, checked: font.value === option.value, onSelect: () => applyStyle(api, font.apply(option.value)) }))}
          onChosen={focusCanvas}
        />
      ) : null}
      <IconButton icon={Layers} label="Bring forward" onClick={(button) => moveLayer(button, 'forward')} />
      <IconButton icon={Link2} label="Link" onClick={(button) => linkSelection(button)} />
      <button
        type="button"
        aria-label="Delete"
        title="Delete (Del)"
        data-toolbar-item
        onClick={() => deleteSelection(api)}
        className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[var(--radius-tree)] text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        <Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
      </button>
      <MoreStyle api={api} state={state} root={root} />
    </div>
  );
}
