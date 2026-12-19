/**
 * @file PageFieldConfig.tsx
 * @description The settings of a `page` field in the field panel: the folder that "Create page" puts new pages in (default: the folder that holds the base) and an optional template page that new pages are cloned from.
 * Used by: the field panel.
 */
import { lazy, Suspense, useState } from 'react';
import type { FieldConfig } from '@/items/bases/types';
import { baseName } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';

const ItemPicker = lazy(() => import('@/items/ItemPicker').then((m) => ({ default: m.ItemPicker })));

const BUTTON = 'h-7 rounded-md border border-[var(--line-2)] px-2 text-xs text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

type Slot = 'folder' | 'template';

function Row({ label, slot, config, empty, onPick, onClear }: { label: string; slot: Slot; config: FieldConfig; empty: string; onPick: () => void; onClear: () => void }) {
  const id = typeof config[slot] === 'string' ? (config[slot] as string) : '';
  const item = useItemsStore((s) => (id ? s.byId[id] : undefined));
  return (
    <div className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
      {label}
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink)]" data-testid={`page-config-${slot}`}>
          {id ? (item ? baseName(item) : 'Not available') : empty}
        </span>
        <button type="button" className={BUTTON} onClick={onPick}>
          Choose…
        </button>
        {id ? (
          <button type="button" className={BUTTON} onClick={onClear}>
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function PageFieldConfig({ config, onChange }: { config: FieldConfig; onChange: (config: FieldConfig) => void }) {
  const [picking, setPicking] = useState<Slot | null>(null);
  const set = (slot: Slot, id: string) => {
    const next = { ...config };
    if (id) next[slot] = id;
    else delete next[slot];
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-2">
      <Row label="New pages go in" slot="folder" config={config} empty="Next to the base" onPick={() => setPicking('folder')} onClear={() => set('folder', '')} />
      <Row label="Template page" slot="template" config={config} empty="None (a blank page)" onPick={() => setPicking('template')} onClear={() => set('template', '')} />
      {picking ? (
        <Suspense fallback={null}>
          <ItemPicker
            title={picking === 'folder' ? 'Choose a folder' : 'Choose a template page'}
            types={picking === 'folder' ? (['folder'] as const) : (['page'] as const)}
            creatable={false}
            onClose={() => setPicking(null)}
            onPick={(item) => {
              set(picking, item.id);
              setPicking(null);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
