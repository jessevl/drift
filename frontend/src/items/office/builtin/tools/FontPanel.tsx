/**
 * @file FontPanel.tsx
 * @description The font menu of all three editors: a "Find a font" field, then the fonts in groups (in this document, sans serif, serif, monospace, other), each name drawn in its own face, the current one checked; a font drawn by a stand-in face says so ("as Carlito").
 * Used by: the format tool rows (DocxTools, XlsxTools, PptxTools).
 */
import { useEffect, useMemo, useState } from 'react';
import { LineIcon } from '@frameer/icons/LineIcon';
import { MenuField, MenuList } from './menu';
import type { MenuEntry } from './menuKit';
import { faceName, GROUP_LABELS, groupOf, loadFaces, previewStack, type FontGroup } from './fontFaces';

/** One font the editor offers. */
export interface FontChoice {
  family: string;
  /** The editor's own CSS stack for it, when it gives one. */
  css?: string;
  /** The editor's group for it: `document` for a font only this document uses. */
  group?: string;
}

const ORDER: FontGroup[] = ['document', 'sans-serif', 'serif', 'monospace', 'other'];

export function FontPanel({ fonts, current, onPick, close }: { fonts: readonly FontChoice[]; current: string | null; onPick: (family: string) => void; close: () => void }) {
  const [query, setQuery] = useState('');
  const families = useMemo(() => fonts.map((font) => font.family), [fonts]);
  useEffect(() => loadFaces(families), [families]);
  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = fonts.filter((font) => !q || font.family.toLowerCase().includes(q));
    // The current font is listed even when the editor does not offer it (a font only this document names).
    if (current && !q && !fonts.some((font) => font.family.toLowerCase() === current.toLowerCase())) shown.unshift({ family: current, group: 'document' });
    const grouped = new Map<FontGroup, MenuEntry[]>();
    for (const font of shown) {
      const kind = groupOf(font.family, font.group);
      const group: FontGroup = font.group === 'document' ? 'document' : kind;
      const face = faceName(font.family);
      const list = grouped.get(group) ?? [];
      list.push({
        id: `font-${font.family}`,
        label: font.family,
        labelStyle: { fontFamily: previewStack(font.family, kind, font.css), fontSize: 14, fontWeight: 400 },
        example: face && face.toLowerCase() !== font.family.toLowerCase() ? `as ${face}` : undefined,
        checked: current?.toLowerCase() === font.family.toLowerCase(),
        onClick: () => onPick(font.family),
      });
      grouped.set(group, list);
    }
    return ORDER.flatMap((group) => (grouped.get(group) ?? []).map((entry, i) => (i === 0 ? { ...entry, heading: GROUP_LABELS[group], divider: group !== 'document' && grouped.has('document') && group === ORDER.find((g) => g !== 'document' && grouped.has(g)) } : entry)));
  }, [fonts, query, current, onPick]);
  return (
    <div className="flex flex-col">
      <div className="px-0.5 pb-1.5 pt-0.5">
        <MenuField label="Find a font" placeholder="Find a font" value={query} onChange={setQuery} lead={<LineIcon name="search" size={16} inherit className="text-[var(--ink-2)]" />} />
      </div>
      {entries.length > 0 ? <MenuList entries={entries} close={close} /> : <p className="px-2 py-2 text-[13px] text-[var(--ink-2)]">No font is called that.</p>}
    </div>
  );
}
