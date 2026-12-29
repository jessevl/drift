/**
 * @file render-app-icons.mjs
 * @description Writes the app icon files in public/icons from the icon kit (src/items/icons): the five SVGs (no backdrop, backdrop, maskable, small, outline), the favicon, the PNGs the manifest and the home screen use (with and without the backdrop), and the glass pictures of the sections the PWA shortcuts show. As in Lighthouse, each small PNG comes from the drawing made for its size, without the paper card: small (the 16 px grid, also the SVG favicon) for 16 px, flat for 32 px and the favicon PNG, rail for 48 px; the full tile from 72 px. The output is committed; rerun it after changing the icon kit.
 *
 * Usage: npm run icons
 * The kit is plain TypeScript with no imports outside its folder, so Node (24+) loads it directly.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { suiteIconPngs, suiteIconSvgs } from '../frameer/src/icons/suiteIconFiles.ts';
import { kindSvg } from '../frameer/src/icons/draw.ts';
import { SECTION_ART } from '../frameer/src/icons/kinds.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../public/icons');

async function png(svg, size, file) {
  await sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toFile(join(OUT, file));
  console.log(`wrote ${file}`);
}

mkdirSync(OUT, { recursive: true });
for (const [name, svg] of Object.entries(suiteIconSvgs('drift'))) writeFileSync(join(OUT, name), svg);
for (const [file, svg, size] of suiteIconPngs('drift')) await png(svg, size, file);
// The card without the backdrop, for the manifest's `any` icons (Windows shows them as they are).
for (const size of [192, 512]) await png(suiteIconSvgs('drift')['app-icon-no-backdrop.svg'], size, `icon-no-backdrop-${size}.png`);

// The sections' glass pictures, for the manifest's shortcuts.
for (const [section, art] of Object.entries(SECTION_ART)) {
  const svg = kindSvg(art.kind, art.hue, { layout: art.layout, prefix: section }).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"');
  await png(svg, 192, `shortcut-${section}.png`);
}
console.log('Done.');
