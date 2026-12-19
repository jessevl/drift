/**
 * @file fonts.ts
 * @description Keeps the editors' fonts on Drift's own origin. The bundled `@betteroffice/fonts` entry is emitted by the build as hashed assets next to the chunks (no CDN), and the optional fallback that would fetch missing families from jsDelivr or Bunny Fonts is switched off. Drift never calls a third-party server.
 *
 * Used by: the docx and pptx panes.
 */
import { configureFontCdn } from '@betteroffice/fonts';

let configured = false;

/** Call before mounting an editor; the first call switches the remote fallback off for the whole page. */
export function selfHostFonts(): void {
  if (configured) return;
  configured = true;
  configureFontCdn({ baseUrl: false });
}
