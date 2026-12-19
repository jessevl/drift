/**
 * @file glyphCopies.tsx
 * @description Icons a long task list repeats in every row, drawn from one shared copy. A glass glyph is about sixty SVG elements and a line icon about twenty (its gradients included), each written as markup, so a row of All tasks was mostly icon internals and they were the largest cost of opening the view. The first icon of a look is drawn for real; right after, a copy of it goes into a hidden sprite that stays in the page, and every later one is a two-element `<svg><use>` of it. Colors stay CSS variables, so a theme switch recolors the copy as it does the original; the gradients of a copy take their color from the copy's own context, so a look includes the color it is drawn in. Copies are pixel-identical to the originals (checked in light and dark). On a cold first visit no look is kept yet, so every row of the first render used to draw its full icon (Upcoming at 4x CPU: 2,800 of 4,100 new elements were icon internals); now the first icon of a look claims the original and the others of that render wait as an empty box of the same size, then take the copy in a layout effect, before the first paint.
 * Used by: ListGlyph, the line icons of the task details line (DateBadge, TaskMeta).
 */
import { useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react';

const SPRITE_ID = 'task-glyph-copies';

interface KeptCopy {
  id: string;
  /** Inline style and class of the element around the original (`--glyph-fg` and the glyph classes of a list glyph). */
  style: CSSProperties;
  className: string;
}

const kept = new Map<string, KeptCopy>();
/** The icon drawing the original of a look not kept yet; the others of that look wait for its copy. */
const claims = new Map<string, object>();
/** Claimers that reached the page (a claim made in a render React threw away has no mounted owner). */
const mounted = new WeakSet<object>();
/** Waiters to wake when a look is kept. */
const waiting = new Map<string, Set<() => void>>();

function sprite(): HTMLElement {
  const found = document.getElementById(SPRITE_ID);
  if (found) return found;
  const el = document.createElement('div');
  el.id = SPRITE_ID;
  el.setAttribute('aria-hidden', 'true');
  // Out of sight but rendered: a gradient or filter under `display: none` would not paint where it is used.
  el.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
  document.body.appendChild(el);
  return el;
}

/** Copies the drawn `svg` (with the element around it, which carries its color) into the sprite under the look's name. */
function keep(look: string, around: HTMLElement, svg: SVGSVGElement, color: string | undefined): void {
  if (kept.has(look)) return;
  const id = `task-glyph-${kept.size}`;
  const holder = around.cloneNode(false) as HTMLElement;
  if (color) holder.style.color = color;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('id', id);
  holder.appendChild(copy);
  sprite().appendChild(holder);
  kept.set(look, { id, style: styleOf(around.getAttribute('style') ?? ''), className: around.className });
  claims.delete(look);
  for (const wake of waiting.get(look) ?? []) wake();
  waiting.delete(look);
}

/** The `style` attribute of a kept copy as a React style (only custom properties and sizes are ever in it). */
function styleOf(css: string): CSSProperties {
  const out: Record<string, string> = {};
  for (const part of css.split(';')) {
    const at = part.indexOf(':');
    if (at < 0) continue;
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (!key || !value) continue;
    out[key.startsWith('--') ? key : key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }
  return out as CSSProperties;
}

interface CopiedProps {
  /** What makes two icons look alike, color included. */
  look: string;
  /** The real icon, drawn while there is no copy of its look. */
  children: ReactNode;
  /** Draws the copy. */
  copy: (kept: KeptCopy) => ReactNode;
  /** Finds, in the drawn original, the element around the `svg` (holding its color) and whether it is complete. */
  pick: (host: HTMLElement) => { around: HTMLElement; svg: SVGSVGElement } | null;
  /** The color the original inherits from the text around it, given to its copy in the sprite. */
  color?: string;
  /** Drawn, at the icon's size, while another icon of the look draws the original; without it every icon draws until the copy is kept. */
  placeholder?: ReactNode;
}

export function Copied({ look, children, copy, pick, color, placeholder }: CopiedProps) {
  const known = kept.get(look);
  const host = useRef<HTMLSpanElement>(null);
  const [me] = useState(() => ({}));
  const [, wake] = useReducer((n: number) => n + 1, 0);
  if (!known && placeholder !== undefined && !claims.has(look)) claims.set(look, me);
  const waits = !known && placeholder !== undefined && claims.get(look) !== me;
  useLayoutEffect(() => {
    if (kept.has(look)) {
      if (waits) wake();
      return;
    }
    if (!waits) {
      mounted.add(me);
      if (!host.current) return;
      const found = pick(host.current);
      if (found) keep(look, found.around, found.svg, color);
      return;
    }
    const owner = claims.get(look);
    if (owner === undefined || !mounted.has(owner)) {
      // The claimer never reached the page or left it: draw the original here.
      claims.set(look, me);
      wake();
      return;
    }
    const set = waiting.get(look) ?? new Set<() => void>();
    set.add(wake);
    waiting.set(look, set);
    return () => {
      set.delete(wake);
    };
  });
  useLayoutEffect(
    () => () => {
      mounted.delete(me);
      if (claims.get(look) === me) {
        claims.delete(look);
        // Hand the original to a waiter of the look.
        const first = waiting.get(look)?.values().next().value;
        first?.();
      }
    },
    [look, me],
  );
  if (known) return copy(known);
  if (waits) return placeholder;
  return (
    <span ref={host} className="contents">
      {children}
    </span>
  );
}

/** A line icon (`LineIcon`, through the `lucide` module) at a fixed size, copied per name and color. */
export function LineCopy({ name, color, className, children }: { name: string; color: string; className: string; children: ReactNode }) {
  return (
    <Copied
      look={`line|${name}|${color}|${className}`}
      color={color}
      placeholder={<svg aria-hidden="true" className={className} />}
      pick={(host) => {
        const svg = host.querySelector('svg');
        return svg ? { around: host, svg } : null;
      }}
      copy={(known) => (
        <svg aria-hidden="true" overflow="visible" className={className}>
          <use href={`#${known.id}`} width="100%" height="100%" />
        </svg>
      )}
    >
      {children}
    </Copied>
  );
}
