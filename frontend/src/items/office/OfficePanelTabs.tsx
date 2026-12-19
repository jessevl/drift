/**
 * @file OfficePanelTabs.tsx
 * @description The side panel's tabs while a document editor adds pages to it (Word: Info, Outline, Comments): a row of tabs above the page, Info being the panel's own content. Without such pages it draws the Info content alone, unchanged.
 * Used by: InfoPanel.
 */
import type { ReactNode } from 'react';
import { useOfficePanelStore } from '@/stores/officePanelStore';

export function OfficePanelTabs({ children }: { children: ReactNode }) {
  const tabs = useOfficePanelStore((s) => s.tabs);
  const active = useOfficePanelStore((s) => s.active);
  const show = useOfficePanelStore((s) => s.show);
  const setTarget = useOfficePanelStore((s) => s.setTarget);
  if (tabs.length === 0) return <>{children}</>;
  const all = [{ id: 'info', label: 'Info' }, ...tabs];
  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label="Side panel" className="flex gap-1 rounded-full bg-[var(--paper-2)] p-1">
        {all.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`office-panel-tab-${tab.id}`}
            aria-selected={active === tab.id}
            aria-controls={`office-panel-${tab.id}`}
            onClick={() => show(tab.id)}
            className="h-8 flex-1 rounded-full text-[13px] font-medium text-[var(--ink-2)] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-selected:bg-[var(--paper)] aria-selected:text-[var(--ink)] aria-selected:shadow-[inset_0_0_0_1px_var(--line-2)]"
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="office-panel-info" aria-labelledby="office-panel-tab-info" hidden={active !== 'info'}>
        {children}
      </div>
      {tabs.map((tab) => (
        <div key={tab.id} role="tabpanel" id={`office-panel-${tab.id}`} aria-labelledby={`office-panel-tab-${tab.id}`} hidden={active !== tab.id} ref={(element) => setTarget(tab.id, element)} />
      ))}
    </div>
  );
}
