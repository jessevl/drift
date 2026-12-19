/**
 * @file glassComponents.tsx
 * @description The glass icon of a glyph kind as an icon component (the shape of a Lucide icon: `className` and `size`), for the places that take an icon component: the registry's type icon (create menus, container tabs, quick rows). The size comes from the caller's class, 20 px otherwise.
 * Used by: registry.ts.
 */
import type { LucideIcon } from './lucide';
import { GlassIcon } from '@frameer/icons/GlassIcon';
import type { KindKey } from '@frameer/icons/kinds';

const made = new Map<KindKey, LucideIcon>();

export function glassIconOf(kind: KindKey): LucideIcon {
  const hit = made.get(kind);
  if (hit) return hit;
  function Glass({ size, className }: { size?: number | string; className?: string }) {
    return <GlassIcon kind={kind} size={className ? null : typeof size === 'number' ? size : 20} className={className} />;
  }
  // Callers render it as they rendered the Lucide icon: a component taking `className` and `size`.
  const component = Glass as unknown as LucideIcon;
  made.set(kind, component);
  return component;
}
