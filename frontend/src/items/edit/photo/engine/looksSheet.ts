/**
 * @file looksSheet.ts
 * @description The looks' contact sheet (`make looks-sheet`): every offered look (film and creative) at 100% on every fixture, grouped as in the editor, with each guardrail measurement as a pass or fail badge against the look's own limits (lookLimits.json), the Vivid label of the bold ones and the film-character effects it sets (halation, bloom, grain and colour grain), then the retired looks, each with the offered look it was retired for and their mean ΔE2000 on that fixture, plus a dusk street where the glows show (no guardrails there: it is not a guardrail fixture), as one self-contained HTML page for review. The picture encoder is passed in, so this module stays free of Node APIs.
 * Used by: looksSheet.test.ts (which writes the file when LOOKS_SHEET_OUT is set).
 */
import type { Rgba8 } from './cpuRender';
import { checkLook, meanDeltaE, renderLook, type LookChecks, type LookLimits } from './guardrails';
import LOOK_LIMITS from './lookLimits.json';
import { LOOK_GROUP_LABELS, LOOK_GROUPS, lookById, LOOKS, RETIRED_LOOKS, type Look } from './looks';

export interface SheetFixture {
  name: string;
  image: Rgba8;
  skin: boolean;
  /** A fixture for showing the effects, without guardrail measurements. */
  showcase?: boolean;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** The badges of one look on one fixture against its own limits, and whether it passed every check. */
export function badges(look: Look, c: LookChecks, skin: boolean): { text: string; ok: boolean }[] {
  const l = (LOOK_LIMITS as Record<string, LookLimits | undefined>)[look.id];
  if (!l) return [{ text: 'No limits', ok: false }];
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  const out = [{ text: `Clipped ${pct(c.clipped)}`, ok: c.clipped <= l.clipped }];
  if (look.group === 'mono') return [{ text: `Chroma ${c.maxChroma.toFixed(1)}`, ok: c.maxChroma <= l.maxChroma }, ...out];
  if (look.vivid) out.unshift({ text: 'Vivid', ok: true });
  if (skin) {
    out.push({ text: `Skin ΔE ${c.skinDeltaE.toFixed(1)}`, ok: c.skinDeltaE <= l.skinDeltaE });
    out.push({ text: `Skin hue ${c.skinHue.toFixed(1)}°`, ok: c.skinHue <= l.skinHue });
  }
  const sign = c.chroma >= 0 ? '+' : '−';
  out.push({ text: `Chroma ${sign}${Math.abs(c.chroma * 100).toFixed(0)}%`, ok: c.chroma >= l.chromaMin && c.chroma <= l.chromaMax });
  out.push({ text: `Hue band ${c.bandRotation.toFixed(1)}°`, ok: c.bandRotation <= l.bandRotation });
  return out;
}

/** The film-character effects a look sets, as neutral badges ("Grain 40", "Halation 70", "Bloom 10", "Colour grain 40"). */
export function effectBadges(look: Look): { text: string; ok: boolean }[] {
  const fx = look.settings.effects;
  const out: { text: string; ok: boolean }[] = [];
  if (fx.grain > 0) out.push({ text: `Grain ${fx.grain}`, ok: true });
  if (fx.halation > 0) out.push({ text: `Halation ${fx.halation}`, ok: true });
  if (fx.bloom > 0) out.push({ text: `Bloom ${fx.bloom}`, ok: true });
  if (fx.grainColor > 0 && fx.grain > 0) out.push({ text: `Colour grain ${fx.grainColor}`, ok: true });
  return out;
}

/** The sheet's HTML. `encode` turns RGBA pixels into a data URL (PNG). */
export function looksSheetHtml(fixtures: SheetFixture[], encode: (pixels: Uint8ClampedArray, w: number, h: number) => string): string {
  const pages = fixtures.map((f, index) => {
    const card = (name: string, note: string, pixels: Uint8ClampedArray, checks: { text: string; ok: boolean }[], effects: { text: string }[] = []) => {
      const failed = checks.some((c) => !c.ok);
      return `<article class="card${failed ? ' failed' : ''}"><img alt="${esc(name)} on ${esc(f.name)}" src="${encode(pixels, f.image.w, f.image.h)}"><h3>${esc(name)}</h3><p>${esc(note)}</p><div class="checks">${checks
        .map((c) => `<span class="${c.ok ? 'pass' : 'fail'}">${esc(c.text)}</span>`)
        .join('')}${effects.map((e) => `<span class="fx">${esc(e.text)}</span>`).join('')}</div></article>`;
    };
    const renders = new Map<string, Uint8ClampedArray>();
    const rendered = (id: string) => {
      const known = renders.get(id);
      if (known) return known;
      const r = renderLook(f.image, id, true);
      renders.set(id, r);
      return r;
    };
    const groups = LOOK_GROUPS.map((group) => {
      const cards = LOOKS.filter((l) => l.group === group).map((look) =>
        card(look.name, look.note, rendered(look.id), f.showcase ? [] : badges(look, checkLook(f.image, look.id, f.skin), f.skin), effectBadges(look)),
      );
      return `<section><h2>${LOOK_GROUP_LABELS[group]}</h2><div class="grid">${cards.join('')}</div></section>`;
    });
    const retired = RETIRED_LOOKS.map((look) => {
      const by = lookById(look.retiredFor);
      const d = by ? meanDeltaE(rendered(look.id), rendered(by.id)) : 0;
      return card(look.name, look.note, rendered(look.id), [{ text: `Retired for ${by?.name ?? '?'} · ΔE ${d.toFixed(1)}`, ok: true }], effectBadges(look));
    });
    groups.push(`<section><h2>Retired: no longer offered</h2><div class="grid">${retired.join('')}</div></section>`);
    const reference = `<section><h2>Reference</h2><div class="grid">${card('Original', 'The photo as decoded, no look applied.', renderLook(f.image, null), [{ text: 'Reference', ok: true }])}</div></section>`;
    return `<div class="page" data-index="${index}"${index === 0 ? '' : ' hidden'}><p class="fixture">Fixture ${index + 1} of ${fixtures.length} · ${esc(f.name)}</p>${reference}${groups.join('')}</div>`;
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Looks contact sheet</title>
<style>
body{margin:0;padding:24px;font:14px system-ui,sans-serif;background:#f5f4f1;color:#1c1b1a}
main{background:#fff;border:1px solid #ece8e2;border-radius:24px;padding:24px 26px;display:flex;flex-direction:column;gap:20px}
h1{margin:0;font-size:24px}h2{margin:0 0 10px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#6f6a64}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px}
.card{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:16px;border:1px solid #ece8e2;background:#faf9f7}
.card.failed{border:1.5px dashed #b3412f}.card img{width:100%;border-radius:10px;image-rendering:auto}
.card h3{margin:0;font-size:14.5px}.card p{margin:0;font-size:12.5px;color:#6f6a64}
.checks{display:flex;flex-wrap:wrap;gap:5px}.checks span{font-size:11.5px;border-radius:999px;padding:1px 8px}
.pass{color:#2f7d5b;background:rgba(47,125,91,.1)}.fx{color:#5b4fa0;background:rgba(91,79,160,.1)}.fail{color:#b3412f;background:rgba(179,65,47,.1);font-weight:600}
nav{display:flex;gap:8px;align-items:center}nav button{width:34px;height:34px;border-radius:50%;border:1px solid #e0dbd3;background:#fff}
</style></head><body><main>
<header><p>make looks-sheet</p><h1>Looks on each fixture, at 100%</h1><p>Each look is a Lightroom preset of EmulsionPresets (MIT, commit 0cdb71c) turned into the editor's sliders, kept faithful to the preset, with the film-character effects the presets cannot carry (halation, bloom, colour grain; purple badges) from scripts/looks-overlay.json. Each green or red badge compares a measurement with the look's own limits (what it measured when it was reviewed, plus a small margin), so a change in how a look renders shows here and fails the tests; Vivid marks the bold looks. The retired looks close each page with their mean ΔE2000 from the look the picker offers instead (retired below 3). The dusk street shows the glows (street lamps, a glint, neon, a blown shop window; lit windows, a white wall and a bright sky that must not glow) and has no guardrails.</p>
<nav aria-label="Fixture"><button type="button" aria-label="Previous fixture" data-step="-1">‹</button><button type="button" aria-label="Next fixture" data-step="1">›</button></nav></header>
${pages.join('\n')}
</main>
<script>
let at = 0;
const pages = document.querySelectorAll('.page');
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
  pages[at].hidden = true;
  at = (at + Number(b.dataset.step) + pages.length) % pages.length;
  pages[at].hidden = false;
}));
</script></body></html>
`;
}
