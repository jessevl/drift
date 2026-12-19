/**
 * @file ToolPanel.tsx
 * @description What the chosen tool shows: its title, one line of what it does (on phones only for screen readers) and a Reset for the whole tool, the histogram (with the clipping toggle) for the tools that change tones and colors (the Curve draws it behind its graph), then the tool's own controls. The same panel fills the desktop side panel and the phone sheet.
 * Used by: the photo editor.
 */
import type { Recipe } from './engine/recipe';
import { ColorTool, EffectsTool, LightTool } from './AdjustTools';
import { ResetButton, type Change } from './controls';
import { CropSection } from './CropSection';
import { CurveSection } from './CurveSection';
import { HealSection } from './HealSection';
import { HistogramView } from './HistogramView';
import type { Histogram } from './histogram';
import type { LocalTools } from './localTools';
import { LooksSection } from './LooksSection';
import { MasksSection } from './MasksSection';
import type { PhotoSession } from './session';
import type { TargetState } from './tactile/targetMath';
import { PHOTO_TOOLS, resetTool, toolDef, toolEdited, type ToolId } from './toolList';

export interface ToolPanelProps {
  tool: ToolId;
  session: PhotoSession | null;
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  onPreview: (recipe: Recipe | null) => void;
  onAutoWhiteBalance: () => void;
  onAutoTone: () => void;
  picking: boolean;
  onPick: () => void;
  tools: LocalTools;
  histogram: Histogram | null;
  facts: string[];
  clipping: boolean;
  onClipping: () => void;
  /** The targeted adjustment of the colour mixer. */
  target: TargetState;
  onTarget: (target: TargetState) => void;
  phone?: boolean;
}

function ToolBody(p: ToolPanelProps) {
  const shared = { recipe: p.recipe, onChange: p.onChange, onCommit: p.onCommit, phone: p.phone ?? false };
  switch (p.tool) {
    case 'looks':
      return <LooksSection session={p.session} {...shared} onPreview={p.onPreview} />;
    case 'light':
      return <LightTool {...shared} onAuto={p.onAutoTone} />;
    case 'color':
      return <ColorTool {...shared} onAutoWhiteBalance={p.onAutoWhiteBalance} picking={p.picking} onPick={p.onPick} target={p.target} onTarget={p.onTarget} />;
    case 'curve':
      return <CurveSection {...shared} histogram={p.histogram} />;
    case 'effects':
      return <EffectsTool {...shared} />;
    case 'crop':
      return <CropSection {...shared} source={[p.session?.bitmap.width ?? 1, p.session?.bitmap.height ?? 1]} />;
    case 'heal':
      return <HealSection {...shared} tools={p.tools} />;
    case 'masks':
      return <MasksSection {...shared} tools={p.tools} />;
  }
}

export function ToolPanel(p: ToolPanelProps) {
  const def = toolDef(p.tool);
  const Glyph = def.icon;
  const edited = toolEdited(p.tool, p.recipe);
  return (
    <div role="tabpanel" id="tool-panel" aria-labelledby={`tool-tab-${p.tool}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className={`flex flex-none items-start gap-2.5 px-4 ${p.phone ? 'pb-1 pt-2.5' : 'pb-2 pt-3.5'}`}>
        <Glyph className="mt-0.5 h-5 w-5 flex-none text-[var(--ink-2)]" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-[15px] font-semibold leading-5 text-[var(--ink)]">{def.label}</h2>
          {/* The phone keeps its little height for the controls; the tool's name says enough there. */}
          <p className={`m-0 text-[12px] leading-4 text-[var(--ink-2)] ${p.phone ? 'sr-only' : ''}`}>{def.about}</p>
        </div>
        <ResetButton label={`Reset ${def.label}`} onReset={edited ? () => p.onChange(resetTool(p.tool, p.recipe)) : undefined} />
      </div>
      <div key={p.tool} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-4">
        {!p.phone && !PHOTO_TOOLS.has(p.tool) && p.tool !== 'curve' ? <HistogramView histogram={p.histogram} facts={p.facts} clipping={p.clipping} onClipping={p.onClipping} /> : null}
        <ToolBody {...p} />
      </div>
    </div>
  );
}
