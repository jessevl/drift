/**
 * @file SlashIcon.tsx
 * @description The tile icon of a slash entry from the registry's icon key: `line:<name>` a Drift line icon, `mono:<label>` a mono
 * label (H1, 1.), else one of Frameer's named icons (`quote`, `minus`, `table`, `toc`, `layout`); an unknown key shows its first
 * letter, so a new entry never draws an empty tile.
 * Used by: SlashMenu, BlockMenu (Turn into).
 */
import type { ComponentType } from 'react';
import { LayoutIcon, MinusIcon, QuoteIcon, TableIcon, TableOfContentsIcon } from '@frameer/components/common/Icons';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { allLineNames } from '@frameer/icons/line';

const NAMED: Readonly<Record<string, ComponentType<{ className?: string }>>> = { quote: QuoteIcon, minus: MinusIcon, table: TableIcon, toc: TableOfContentsIcon, tableOfContents: TableOfContentsIcon, layout: LayoutIcon };

const LINES: ReadonlySet<string> = new Set(allLineNames());
const isLineName = (name: string): name is LineName => LINES.has(name);

export function SlashIcon({ icon }: { icon: string }) {
  if (icon.startsWith('line:')) {
    const name = icon.slice(5);
    if (isLineName(name)) return <LineIcon name={name} size={20} inherit />;
  }
  if (icon.startsWith('mono:')) return <span className="font-mono text-sm font-bold">{icon.slice(5)}</span>;
  const Named = NAMED[icon];
  if (Named) return <Named className="h-5 w-5" />;
  return <span className="font-mono text-sm font-bold">{(icon.split(':').pop() ?? '?').slice(0, 1).toUpperCase()}</span>;
}
