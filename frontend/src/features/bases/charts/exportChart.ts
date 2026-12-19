/**
 * @file exportChart.ts
 * @description Saves a drawn chart as SVG or PNG. The SVG is cloned with every `var(--token)` replaced by its computed color (a file outside the app has no tokens), sized explicitly, and given a filled or transparent background. PNG draws that SVG on a canvas at twice the size.
 * Used by: the chart panel's export menu.
 */
import { saveFile } from '../transfer/saveFile';

export type ExportBackground = 'filled' | 'transparent';

const XMLNS = 'http://www.w3.org/2000/svg';

/** Replaces `var(--name)` in serialized SVG with the element's computed value of that property. */
export function resolveTokens(svg: string, style: Pick<CSSStyleDeclaration, 'getPropertyValue'>): string {
  return svg.replace(/var\((--[\w-]+)\)/g, (_all, name: string) => style.getPropertyValue(name).trim() || '#000000');
}

/** The standalone SVG text of a chart's `<svg>` element. */
export function serializeChart(svg: SVGSVGElement, background: ExportBackground): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const { width, height } = svg.getBoundingClientRect();
  clone.setAttribute('xmlns', XMLNS);
  clone.setAttribute('width', String(Math.round(width)));
  clone.setAttribute('height', String(Math.round(height)));
  clone.removeAttribute('role');
  clone.removeAttribute('aria-label');
  clone.style.overflow = 'hidden';
  for (const el of clone.querySelectorAll('[tabindex],[role]')) {
    el.removeAttribute('tabindex');
    el.removeAttribute('role');
    el.removeAttribute('aria-label');
  }
  const computed = getComputedStyle(svg);
  if (background === 'filled') {
    const rect = document.createElementNS(XMLNS, 'rect');
    rect.setAttribute('width', '100%');
    rect.setAttribute('height', '100%');
    rect.setAttribute('style', 'fill:var(--paper)');
    clone.insertBefore(rect, clone.firstChild);
  }
  // Text keeps the page's font so the export looks like the chart.
  clone.setAttribute('font-family', computed.fontFamily);
  return resolveTokens(new XMLSerializer().serializeToString(clone), computed);
}

const fileName = (title: string, ext: string): string => `${title.replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-') || 'chart'}.${ext}`;

export function exportSvg(svg: SVGSVGElement, title: string, background: ExportBackground): void {
  saveFile(fileName(title, 'svg'), serializeChart(svg, background), 'image/svg+xml;charset=utf-8');
}

export async function exportPng(svg: SVGSVGElement, title: string, background: ExportBackground): Promise<void> {
  const text = serializeChart(svg, background);
  const { width, height } = svg.getBoundingClientRect();
  const scale = 2;
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('The chart could not be drawn to an image.'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available.');
    ctx.scale(scale, scale);
    ctx.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The image could not be made.');
    saveFile(fileName(title, 'png'), blob, 'image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
