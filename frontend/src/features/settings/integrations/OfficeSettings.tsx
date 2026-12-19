/**
 * @file OfficeSettings.tsx
 * @description Settings › Documents: what the document editor is, as rows of Frameer's settings kit. Word, Excel and PowerPoint files open in Drift's built-in editor, in the browser, with nothing to install or configure; other Office formats keep their preview and download. There is nothing to choose, so this is information only.
 *
 * Used by: the settings page (Documents).
 */
import { StatusWord } from '@frameer/components';
import { Group, Row } from '@frameer/settings';

export function OfficeSettings() {
  return (
    <Group title="Document editor" foot="One person edits a file at a time; everyone else sees who is editing it.">
      <Row
        line="fileedit"
        label="Built-in editor"
        hint="In the browser, nothing to install"
        control={
          <span className="flex-none text-[13px] text-[var(--ink-2)]" data-testid="office-status">
            <StatusWord tone="ok">Built in</StatusWord>
          </span>
        }
      />
      <Row line="pages" label="Can edit" value=".docx, .xlsx, .pptx" />
      <Row line="file" label="Preview and download only" hint="OpenDocument (.odt, .ods, .odp), older Office files (.doc, .xls, .ppt), PDF" />
    </Group>
  );
}
