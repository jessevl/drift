/**
 * @file basePanelHeading.ts
 * @description The words a base's side panel heading says for what the panel shows: open settings or an open field first ("Chart settings", "Pivot settings", "View settings", "Block settings"; "Field", "New field"), then an open record, else About this base.
 * Used by: BasePanelHeading.
 */

/** What the panel shows, as the heading needs it; `viewType` is the type of the view whose settings are open. */
export interface PanelShows {
  field: { kind: 'field' | 'new' } | null;
  settings: { kind: 'view' | 'block' } | null;
  openRowId: string | null;
  viewType?: string;
}

/** The heading of a view's or a block's settings: a chart and a pivot say what they are, the other views say View settings. */
export function settingsHeading(kind: 'view' | 'block', viewType: string | undefined): string {
  if (kind === 'block') return 'Block settings';
  if (viewType === 'chart') return 'Chart settings';
  if (viewType === 'pivot') return 'Pivot settings';
  return 'View settings';
}

export function basePanelHeading({ field, settings, openRowId, viewType }: PanelShows): string {
  if (settings) return settingsHeading(settings.kind, viewType);
  if (field) return field.kind === 'new' ? 'New field' : 'Field';
  if (openRowId) return 'Record';
  return 'About this base';
}
