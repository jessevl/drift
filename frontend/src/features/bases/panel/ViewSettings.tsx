/**
 * @file ViewSettings.tsx
 * @description The settings of one view in the side panel, one scroll of sections chosen by its type (settingsModel): a chart's or a pivot's own settings, or the Layout, Fields and Colors of the other views. Customize › Layout, Fields or Colors scrolls its section to the top. Every control saves at once, as it did in the popovers it replaces; a locked view says so instead.
 * Used by: the settings panel.
 */
import { useEffect, useRef } from 'react';
import type { BaseDoc, ViewDef } from '@/items/bases/types';
import type { SettingsSection } from '@/stores/baseRecordStore';
import { moveFieldBefore, setViewColors, setViewField } from '../docOps';
import { ChartSettings } from '../charts/ChartSettings';
import { defaultChartSpec, readChartSpec } from '../charts/chartSpec';
import { PivotSettings } from '../pivot/PivotSettings';
import { defaultPivotSpec, readPivotSpec } from '../pivot/pivotSpec';
import { ColorPanel } from '../panels/ColorPanel';
import { FieldsListPanel } from '../panels/FieldsListPanel';
import { LayoutPanel } from '../panels/LayoutPanel';
import { Section } from './FieldSection';
import { NOTE } from './fieldPanelStyles';
import { changeViewChart, changeViewPivot } from './settingsOps';
import { viewSettingsParts } from './settingsModel';
import { showField } from './showField';

interface Props {
  baseId: string;
  doc: BaseDoc;
  view: ViewDef;
  /** The section to bring into view (an entry of Customize). */
  section?: SettingsSection;
  /** Asked for again (the same entry chosen twice) when it changes. */
  request: object;
  update: (change: (doc: BaseDoc) => BaseDoc, label?: string) => void;
}

const LABELS: Record<SettingsSection, string> = { layout: 'Layout', fields: 'Fields', colors: 'Colors' };

export function ViewSettings({ baseId, doc, view, section, request, update }: Props) {
  const parts = viewSettingsParts(view.type);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!section) return;
    root.current?.querySelector(`[data-settings-section="${section}"]`)?.scrollIntoView({ block: 'start' });
  }, [section, request]);

  if (view.locked) return <p className={NOTE}>This view is locked. Unlock it from its tab menu to change its settings.</p>;
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-5" data-testid="view-settings">
      {parts.map((part) => {
        switch (part) {
          case 'chart': {
            const stored = view.config.chart;
            return <ChartSettings key={part} doc={doc} spec={stored === undefined ? defaultChartSpec(doc) : readChartSpec(doc, stored)} onChange={(fn) => update((d) => changeViewChart(d, view.id, fn))} />;
          }
          case 'pivot': {
            const stored = view.config.pivot;
            return <PivotSettings key={part} doc={doc} spec={stored === undefined ? defaultPivotSpec(doc) : readPivotSpec(doc, stored)} onChange={(fn) => update((d) => changeViewPivot(d, view.id, fn))} />;
          }
          case 'layout':
            return (
              <SettingsPart key={part} part={part}>
                <LayoutPanel baseId={baseId} doc={doc} view={view} onChange={(change) => update(change)} />
              </SettingsPart>
            );
          case 'fields':
            return (
              <SettingsPart key={part} part={part}>
                <FieldsListPanel
                  doc={doc}
                  view={view}
                  onToggle={(id, hidden) => update((d) => setViewField(d, view.id, id, { hidden }), hidden ? 'Hide field' : 'Show field')}
                  onMove={(id, beforeId) => update((d) => moveFieldBefore(d, id, beforeId), 'Move field')}
                  onEdit={(id) => showField({ kind: 'field', id })}
                  onPin={view.type === 'grid' ? (id, pinned) => update((d) => setViewField(d, view.id, id, { pinned: pinned || undefined }), pinned ? 'Freeze column' : 'Unfreeze column') : undefined}
                  onWrap={view.type === 'grid' ? (id, wrap) => update((d) => setViewField(d, view.id, id, { wrap: wrap || undefined }), 'Wrap text') : undefined}
                />
              </SettingsPart>
            );
          case 'colors':
            return (
              <SettingsPart key={part} part={part}>
                <ColorPanel doc={doc} view={view} onChange={(next) => update((d) => setViewColors(d, view.id, next))} />
              </SettingsPart>
            );
        }
      })}
    </div>
  );
}

/** A section of the view's settings, under its kicker, that Customize can scroll to. */
function SettingsPart({ part, children }: { part: SettingsSection; children: React.ReactNode }) {
  return (
    <div data-settings-section={part} className="scroll-mt-4">
      <Section label={LABELS[part]} testId={`settings-${part}`}>
        {children}
      </Section>
    </div>
  );
}
