/**
 * @file paneTypes.ts
 * @description The small contract between the office stage view (BuiltinOfficeEditor) and the three format panes (docx, xlsx, pptx): bytes in, a change signal and a way to serialize out, and the places in Drift's chrome where a pane draws its own tools (the tool row under the docked bar, the pane's controls in the bar, the stage's status line).
 *
 * Used by: BuiltinOfficeEditor and the panes.
 */

/** A serialized document and the editor's version it was taken at (null when the editor cannot say). */
interface PaneSave {
  bytes: Uint8Array;
  version: string | null;
}

export interface PaneApi {
  /** Commits pending input, then serializes the document as OOXML bytes. */
  save: () => Promise<PaneSave>;
  /** Whether an entry is being typed (a spreadsheet's open cell or formula bar), which an autosave would commit half-typed. */
  entering?: () => boolean;
}

/** Elements of Drift's chrome a pane portals its tools into; null until they are mounted. */
export interface PaneSlots {
  /** The tool row under the docked bar. */
  tools: HTMLElement | null;
  /** The pane's own controls in the docked bar, before Share (Word's mode dropdown, PowerPoint's Present). */
  bar: HTMLElement | null;
}

export interface PaneProps {
  bytes: Uint8Array;
  fileName: string;
  readOnly: boolean;
  /** The app's resolved theme, for the editors that take one. */
  dark: boolean;
  slots: PaneSlots;
  onReady: (api: PaneApi) => void;
  /** A committed user edit, with the document version after it. */
  onChange: (version: string | null) => void;
  /** Ctrl/Cmd+S or the editor's own save button. */
  onSaveRequest: () => void;
  onError: (error: Error) => void;
  /** A line for the stage's status line (the sum of the selected cells), or null for none. */
  onStatus?: (text: string | null) => void;
}
