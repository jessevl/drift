/**
 * @file StylePanel.tsx
 * @description The style bar's "More style and arrange" panel: 264 px of drawn tiles, no text rows. Fill pattern, stroke weight and dash, sloppiness and corners, opacity, then (for text and arrows) font, size, alignment and arrowheads, then Arrange: layer order, duplicate, lock, align, group and distribute. Only the sections that apply to the selection appear; a mixed selection shows no current tile.
 *
 * Every style tile goes through `applyStyle` (one undo step, and the style of the next shape); Arrange tiles press Excalidraw's shortcuts or work on the scene, as in ArrangeGroup.
 * Used by: StyleBar (in its More panel), MobileDock (the phone's style sheet, with `edit`).
 */
import type { ReactNode } from 'react';
import { AlignHorizontalSpaceBetween, AlignVerticalSpaceBetween, Copy, Group, Link2, Lock, Trash2, Ungroup } from '@/items/icons/lucide';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { alignSelection, distributeSelection, groupSelection, lockSelection, ungroupSelection } from './arrangeActions';
import { applyStyle, deleteSelection, duplicateSelection, linkSelection, moveLayer } from './editElements';
import { FILL_SWATCHES } from './palette';
import { styleControls, type OptionControl, type StyleControl } from './styleControls';
import { AlignGlyph, ArrowTypeGlyph, EdgeGlyph, FillGlyph, HeadGlyph, LayerGlyph, LineGlyph, RoughGlyph, TextAlignGlyph, Tile, type AlignKind, type LayerKind } from './styleTiles';
import type { ToolbarState } from './toolbarState';

interface StylePanelProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  /** The toolbar's own element: shortcuts are sent to the canvas of the board it belongs to. */
  root: () => Element | null;
  /** Closes the panel and gives the keyboard back to the canvas. */
  done: () => void;
  /** The phone's sheet: it also carries Link and Delete, which the style bar holds on a desktop. */
  edit?: boolean;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{title}</h3>
      {children}
    </section>
  );
}

const Row = ({ cols = 6, children }: { cols?: 4 | 6; children: ReactNode }) => <div className={`grid gap-1 ${cols === 4 ? 'grid-cols-4' : 'grid-cols-6'}`}>{children}</div>;

const LAYERS: readonly { kind: LayerKind; label: string }[] = [
  { kind: 'back', label: 'Send to back' },
  { kind: 'backward', label: 'Send backward' },
  { kind: 'forward', label: 'Bring forward' },
  { kind: 'front', label: 'Bring to front' },
];

const ALIGNS: readonly { kind: AlignKind; label: string }[] = [
  { kind: 'left', label: 'Align left' },
  { kind: 'centerX', label: 'Align centers horizontally' },
  { kind: 'right', label: 'Align right' },
  { kind: 'top', label: 'Align top' },
  { kind: 'centerY', label: 'Align middles vertically' },
  { kind: 'bottom', label: 'Align bottom' },
];

const FILL_PATTERNS = [
  { pattern: 'none', label: 'No fill' },
  { pattern: 'hachure', label: 'Hatched' },
  { pattern: 'cross-hatch', label: 'Cross-hatched' },
  { pattern: 'solid', label: 'Solid' },
] as const;

/** The tiles of one option control, each drawn by `glyph` from its value. */
function OptionTiles({ control, glyph, api }: { control: OptionControl | undefined; glyph: (value: OptionControl['options'][number]['value']) => ReactNode; api: ExcalidrawImperativeAPI }) {
  if (!control) return null;
  return (
    <>
      {control.options.map((option) => (
        <Tile key={String(option.value)} label={option.label} on={control.value === option.value} onClick={() => applyStyle(api, control.apply(option.value))}>
          {glyph(option.value)}
        </Tile>
      ))}
    </>
  );
}

const find = (controls: readonly StyleControl[], id: string): OptionControl | undefined => {
  const found = controls.find((control) => control.id === id);
  return found?.kind === 'options' ? found : undefined;
};

/** The font tiles show "Aa" in the nearest face the page has. */
const FONT_FACES: Record<number, string> = { 5: 'font-[cursive]', 6: 'font-sans', 3: 'font-mono' };

function FillTiles({ state, api }: { state: ToolbarState; api: ExcalidrawImperativeAPI }) {
  const { backgroundColor, fillStyle, mixed } = state.style;
  const none = !mixed.includes('backgroundColor') && backgroundColor === 'transparent';
  const hatchColor = FILL_SWATCHES.find((swatch) => swatch.value !== 'transparent')?.value;
  return (
    <Row cols={4}>
      {FILL_PATTERNS.map(({ pattern, label }) => {
        const on = pattern === 'none' ? none : !none && !mixed.includes('backgroundColor') && !mixed.includes('fillStyle') && fillStyle === pattern;
        return (
          <Tile
            key={pattern}
            label={label}
            on={on}
            onClick={() =>
              applyStyle(api, pattern === 'none' ? { backgroundColor: 'transparent' } : { fillStyle: pattern, ...(backgroundColor === 'transparent' && hatchColor ? { backgroundColor: hatchColor } : {}) })
            }
          >
            <FillGlyph pattern={pattern} />
          </Tile>
        );
      })}
    </Row>
  );
}

function ArrangeTiles({ api, root, done, edit }: { api: ExcalidrawImperativeAPI; root: () => Element | null; done: () => void; edit: boolean }) {
  const run = (action: (from: Element) => void) => () => {
    action(root() ?? document.body);
    done();
  };
  const icon = 'h-[18px] w-[18px]';
  return (
    <Section title="Arrange">
      <Row>
        {LAYERS.map(({ kind, label }) => (
          <Tile key={kind} label={label} on={false} onClick={run((from) => moveLayer(from, kind))}>
            <LayerGlyph kind={kind} />
          </Tile>
        ))}
        <Tile label="Duplicate" on={false} onClick={run((from) => duplicateSelection(from))}>
          <Copy className={icon} aria-hidden="true" />
        </Tile>
        <Tile label="Lock" on={false} onClick={run(() => lockSelection(api))}>
          <Lock className={icon} aria-hidden="true" />
        </Tile>
      </Row>
      <Row>
        {ALIGNS.map(({ kind, label }) => (
          <Tile key={kind} label={label} on={false} onClick={run(() => alignSelection(api, kind))}>
            <AlignGlyph kind={kind} />
          </Tile>
        ))}
      </Row>
      <Row>
        <Tile label="Group" on={false} onClick={run(() => groupSelection(api))}>
          <Group className={icon} aria-hidden="true" />
        </Tile>
        <Tile label="Ungroup" on={false} onClick={run(() => ungroupSelection(api))}>
          <Ungroup className={icon} aria-hidden="true" />
        </Tile>
        <Tile label="Distribute horizontally" on={false} onClick={run(() => distributeSelection(api, 'x'))}>
          <AlignHorizontalSpaceBetween className={icon} aria-hidden="true" />
        </Tile>
        <Tile label="Distribute vertically" on={false} onClick={run(() => distributeSelection(api, 'y'))}>
          <AlignVerticalSpaceBetween className={icon} aria-hidden="true" />
        </Tile>
      </Row>
      {edit ? (
        <Row cols={4}>
          <Tile label="Link" on={false} onClick={run((from) => linkSelection(from))}>
            <Link2 className={icon} aria-hidden="true" />
          </Tile>
          <Tile label="Delete" on={false} onClick={run(() => deleteSelection(api))}>
            <Trash2 className={icon} aria-hidden="true" />
          </Tile>
        </Row>
      ) : null}
    </Section>
  );
}

export function StylePanel({ api, state, root, done, edit = false }: StylePanelProps) {
  const controls = styleControls(state);
  const has = (id: string) => controls.some((control) => control.id === id);
  const opacity = controls.find((control) => control.kind === 'opacity');
  const weight = (value: unknown): number => (value === 1 ? 1.2 : value === 4 ? 4 : 2.4);
  const dash = (value: unknown): 'dashed' | 'dotted' | undefined => (value === 'dashed' || value === 'dotted' ? value : undefined);

  return (
    <div className="flex flex-col gap-2.5 p-2">
      {has('fill') ? (
        <Section title="Fill">
          <FillTiles state={state} api={api} />
        </Section>
      ) : null}
      {has('width') || has('strokeStyle') ? (
        <Section title="Stroke">
          <Row>
            <OptionTiles control={find(controls, 'width')} api={api} glyph={(value) => <LineGlyph weight={weight(value)} />} />
            <OptionTiles control={find(controls, 'strokeStyle')} api={api} glyph={(value) => <LineGlyph weight={2} dash={dash(value)} />} />
          </Row>
        </Section>
      ) : null}
      {has('sloppiness') ? (
        <Section title={has('roundness') ? 'Sloppiness · edges' : 'Sloppiness'}>
          <Row>
            <OptionTiles control={find(controls, 'sloppiness')} api={api} glyph={(value) => <RoughGlyph level={Number(value)} />} />
            {has('roundness') ? <span /> : null}
            <OptionTiles control={find(controls, 'roundness')} api={api} glyph={(value) => <EdgeGlyph round={value === true} />} />
          </Row>
        </Section>
      ) : null}
      {has('fontFamily') ? (
        <Section title="Text">
          <Row>
            <OptionTiles control={find(controls, 'fontFamily')} api={api} glyph={(value) => <span className={`text-[15px] leading-none font-semibold ${FONT_FACES[Number(value)] ?? ''}`}>Aa</span>} />
            <OptionTiles control={find(controls, 'textAlign')} api={api} glyph={(value) => <TextAlignGlyph align={value === 'center' || value === 'right' ? value : 'left'} />} />
          </Row>
          <Row cols={4}>
            <OptionTiles control={find(controls, 'fontSize')} api={api} glyph={(value) => <span className="text-[12px] leading-none font-semibold">{{ 16: 'S', 20: 'M', 28: 'L', 36: 'XL' }[Number(value)] ?? value}</span>} />
          </Row>
        </Section>
      ) : null}
      {has('arrowType') ? (
        <Section title="Arrow">
          <Row>
            <OptionTiles control={find(controls, 'arrowType')} api={api} glyph={(value) => <ArrowTypeGlyph type={value === 'elbow' || value === 'round' ? value : 'sharp'} />} />
          </Row>
          <Row>
            <OptionTiles control={find(controls, 'startArrowhead')} api={api} glyph={(value) => <HeadGlyph head={value === null ? null : String(value)} mirrored />} />
          </Row>
          <Row>
            <OptionTiles control={find(controls, 'endArrowhead')} api={api} glyph={(value) => <HeadGlyph head={value === null ? null : String(value)} />} />
          </Row>
        </Section>
      ) : null}
      {opacity?.kind === 'opacity' ? (
        <Section title="Opacity">
          <div className="flex items-center gap-3 px-1">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={opacity.value}
              aria-label="Opacity"
              onChange={(event) => applyStyle(api, opacity.apply(Number(event.target.value)))}
              className="min-w-0 flex-1 accent-[var(--coral)]"
            />
            <span className="w-9 text-right text-[12px] tabular-nums text-[var(--ink-2)]">{opacity.mixed ? 'Mixed' : `${opacity.value}%`}</span>
          </div>
        </Section>
      ) : null}
      {state.selected.length > 0 ? <ArrangeTiles api={api} root={root} done={done} edit={edit} /> : null}
    </div>
  );
}
