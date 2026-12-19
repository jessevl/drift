/**
 * @file textMetrics.ts
 * @description Text sizing for the toolbar's font controls. Excalidraw measures a text element when it is edited; when the toolbar changes the font size, family or alignment of existing text, the element's width, height and (for text inside a shape) position have to be recomputed here the same way.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (the text measurement helpers, which mirror Excalidraw's internals)
 *
 * Measures with an offscreen canvas, so results depend on the font being loaded; Excalidraw loads its fonts before the
 * first text is drawn. Pure apart from that canvas, and testable with a fake measure function.
 * Used by: editElements.
 */

/** Matches Excalidraw's BOUND_TEXT_PADDING. */
const BOUND_TEXT_PADDING = 5;

/** Excalidraw's font family ids as CSS families. */
const FONT_FAMILY_CSS: Record<number, string> = {
  1: 'Virgil',
  2: 'Helvetica',
  3: 'Cascadia',
  5: 'Excalifont',
  6: 'Nunito',
  7: 'Lilita One',
  8: 'Comic Shanns',
  9: 'Liberation Sans',
};

export function fontString(fontSize: number, fontFamily: number): string {
  return `${fontSize}px ${FONT_FAMILY_CSS[fontFamily] ?? 'Excalifont'}`;
}

/** Width of a line of text in a font, in pixels. */
export type MeasureLine = (text: string, font: string) => number;

let measureCanvas: CanvasRenderingContext2D | null = null;

/** The default measure: a shared offscreen canvas. */
export const measureWithCanvas: MeasureLine = (text, font) => {
  measureCanvas ??= document.createElement('canvas').getContext('2d');
  if (!measureCanvas) return text.length * 8;
  measureCanvas.font = font;
  return measureCanvas.measureText(text).width;
};

/** Wraps text at word boundaries so no line is wider than `maxWidth`. A single long word stays whole. */
export function wrapText(text: string, font: string, maxWidth: number, measure: MeasureLine = measureWithCanvas): string {
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return text;
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (measure(paragraph, font) <= maxWidth) {
      lines.push(paragraph);
      continue;
    }
    let line = '';
    let lineWidth = 0;
    for (const word of paragraph.split(/(\s+)/)) {
      const width = measure(word, font);
      const isSpace = /^\s+$/.test(word);
      if (line && lineWidth + width > maxWidth) {
        lines.push(line.trimEnd());
        line = isSpace ? '' : word;
        lineWidth = isSpace ? 0 : width;
      } else {
        line += word;
        lineWidth += width;
      }
    }
    if (line) lines.push(line.trimEnd());
  }
  return lines.join('\n');
}

/** The box of a block of text. */
export function measureText(text: string, font: string, fontSize: number, lineHeight: number, measure: MeasureLine = measureWithCanvas): { width: number; height: number } {
  const lines = text.split('\n').map((line) => line || ' ');
  return { width: Math.max(...lines.map((line) => measure(line, font))), height: lines.length * fontSize * lineHeight };
}

interface Box {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The room for text along one axis inside a shape (an ellipse or a diamond holds less than its box). */
export function boundTextMax(shape: string, dimension: number): number {
  if (shape === 'ellipse') return Math.round((dimension / 2) * Math.SQRT2) - BOUND_TEXT_PADDING * 2;
  if (shape === 'diamond') return Math.round(dimension / 2) - BOUND_TEXT_PADDING * 2;
  return dimension - BOUND_TEXT_PADDING * 2;
}

/** Where text sits inside its container for the given alignment. */
export function boundTextPosition(
  container: Box,
  text: { width: number; height: number; textAlign: string; verticalAlign: string },
): { x: number; y: number } {
  let offsetX = BOUND_TEXT_PADDING;
  let offsetY = BOUND_TEXT_PADDING;
  if (container.type === 'ellipse') {
    offsetX += (container.width / 2) * (1 - Math.SQRT2 / 2);
    offsetY += (container.height / 2) * (1 - Math.SQRT2 / 2);
  } else if (container.type === 'diamond') {
    offsetX += container.width / 4;
    offsetY += container.height / 4;
  }
  const left = container.x + offsetX;
  const top = container.y + offsetY;
  const roomX = boundTextMax(container.type, container.width);
  const roomY = boundTextMax(container.type, container.height);

  const y = text.verticalAlign === 'top' ? top : text.verticalAlign === 'bottom' ? top + (roomY - text.height) : top + (roomY / 2 - text.height / 2);
  const x = text.textAlign === 'left' ? left : text.textAlign === 'right' ? left + (roomX - text.width) : left + (roomX / 2 - text.width / 2);
  return { x, y };
}
