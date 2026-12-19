/**
 * @file boContract.ts
 * @description Everything Drift's office code assumes about BetterOffice (`@betteroffice/{docx,xlsx,pptx}-react`, pinned at
 * 0.6.1) beyond what its types check, in one place, so an upgrade has one list to verify.
 *
 * Drift leans on the editors in three ways:
 * 1. Public command ids, run through `api.commands` (getState / subscribe / execute). The lists below are the only ids the
 *    tool rows, pills, menus and panes may use: their store props are typed with the narrowed stores here, so an id that
 *    is not listed does not compile, and an id BetterOffice drops from its types fails the `satisfies` below.
 * 2. Reaches into the editors' own DOM (selectors, attributes, synthetic keys) where 0.6.1 has no host API: the DOM
 *    constants below. The code imports them; no copy lives anywhere else.
 * 3. CSS that matches the editors' markup (editorTheme.css, panes/PptxPane.css, panes/XlsxPane.css, tools/xlsxSheets.css):
 *    their structural hooks are listed in CSS_HOOKS (a CSS file cannot import them; boContract.test.ts checks the list
 *    covers the files), and editorTheme.css's `[style*=…]` colour matches are read from the file itself by the spec.
 *
 * Upgrading BetterOffice:
 * 1. Bump the three `-react` packages (and their engines) together, exact versions; `npm install`.
 * 2. `make check`: a renamed or dropped command id fails the typecheck here.
 * 3. `npm run build`, then run e2e/office-contract.spec.ts with the office specs (office-editor, builtin-office-save,
 *    office-formulas). The contract spec opens a real document of each kind and checks every id in the command registry,
 *    every DOM constant and CSS hook in the rendered editors, and every colour editorTheme.css remaps. A failure names
 *    the constant: find what the new version does instead, change the constant (and the code using it, if the
 *    behaviour moved), and re-run.
 * 4. Look at all three editors in light and dark (docs/guides/OFFICE.md, "Updating BetterOffice").
 *
 * Plain data and types only (no components), so react-refresh and knip stay quiet.
 * Used by: the office panes and tools, boContract.test.ts and e2e/office-contract.spec.ts.
 */
import type {
  DocxCommandArgs,
  DocxCommandId,
  DocxCommandResult,
  DocxCommandState,
} from '@betteroffice/docx-react';
import type {
  XlsxCommandArgs,
  XlsxCommandId,
  XlsxCommandResult,
  XlsxCommandState,
  XlsxPluginCommandId,
  XlsxPluginCommandResult,
  XlsxPluginCommandState,
} from '@betteroffice/xlsx-react';
import type {
  PptxCommandArgs,
  PptxCommandId,
  PptxCommandResult,
  PptxCommandState,
} from '@betteroffice/pptx-react';

/* 1. Command ids ------------------------------------------------------------------------------------------------- */

/** The Word editor's commands Drift runs or reads. */
export const DOCX_COMMANDS = [
  'alignment', 'bold', 'bulletList', 'clearFormatting', 'copy', 'cut', 'editingMode', 'fontFamily', 'fontSize',
  'highlightColor', 'imageProperties', 'imageTransform', 'imageWrap', 'indent', 'insertImage', 'insertLink',
  'insertPageBreak', 'insertSectionBreakContinuous', 'insertSectionBreakNextPage', 'insertTOC', 'insertTable',
  'italic', 'lineSpacing', 'numberedList', 'outdent', 'pageSetup', 'paragraphSpacing', 'paragraphSpacingDialog',
  'paragraphStyle', 'paste', 'pasteAsPlainText', 'print', 'redo', 'reviewAccept', 'reviewNext', 'reviewPrevious',
  'reviewReject', 'selectAll', 'setLtr', 'setRtl', 'strikethrough', 'subscript', 'superscript', 'tableAction',
  'tableGridlines', 'textColor', 'underline', 'undo', 'watermark', 'zoom',
] as const satisfies readonly DocxCommandId[];

/** The spreadsheet editor's commands Drift runs or reads (Drift's own plugin commands are not BetterOffice's). */
export const XLSX_COMMANDS = [
  'bold', 'borderColor', 'borderPreset', 'borderStyle', 'clearContents', 'copy', 'cut', 'decimalPlaces',
  'deleteColumns', 'deleteRows', 'deleteSheet', 'exportPng', 'fillColor', 'findReplace', 'fontFamily', 'fontSize',
  'fontSizeStep', 'horizontalAlignment', 'insertColumns', 'insertRows', 'insertSheet', 'italic', 'merge',
  'moveSheet', 'numberFormat', 'paintFormat', 'paste', 'pastePlainText', 'print', 'redo', 'renameSheet',
  'strikethrough', 'textColor', 'textWrapping', 'undo', 'verticalAlignment', 'zoom',
] as const satisfies readonly XlsxCommandId[];

/** The slide editor's commands Drift runs or reads. */
export const PPTX_COMMANDS = [
  'alignment', 'bold', 'copy', 'cut', 'deleteObject', 'deleteSlide', 'duplicateSlide', 'exportPng', 'fontFamily',
  'fontSize', 'fontSizeStep', 'insertImage', 'insertSlide', 'italic', 'paste', 'pasteAsPlainText', 'redo',
  'shapeAdjustment', 'shapeFill', 'shapeStrokeColor', 'shapeStrokeWidth', 'slideshow', 'strikethrough', 'textColor',
  'tool', 'underline', 'undo', 'zOrder', 'zoom',
] as const satisfies readonly PptxCommandId[];

export type DocxCommand = (typeof DOCX_COMMANDS)[number];
export type XlsxCommand = (typeof XLSX_COMMANDS)[number];
export type PptxCommand = (typeof PPTX_COMMANDS)[number];

/** The Word command store, narrowed to DOCX_COMMANDS. */
export interface DocxStore {
  getState<K extends DocxCommand>(id: K, args?: DocxCommandArgs[K]): DocxCommandState<K>;
  subscribe(listener: () => void): () => void;
  execute<K extends DocxCommand>(id: K, args: DocxCommandArgs[K]): Promise<DocxCommandResult>;
}

/** The spreadsheet command store, narrowed to XLSX_COMMANDS; Drift's plugins' commands pass as well. */
export interface XlsxStore {
  getState<K extends XlsxCommand>(id: K, args?: XlsxCommandArgs[K]): XlsxCommandState<K>;
  getState(id: XlsxPluginCommandId, args?: null): XlsxPluginCommandState;
  subscribe(listener: () => void): () => void;
  execute<K extends XlsxCommand>(id: K, args: XlsxCommandArgs[K]): Promise<XlsxCommandResult>;
  execute(id: XlsxPluginCommandId, args: null): Promise<XlsxPluginCommandResult>;
}

/** The slide command store, narrowed to PPTX_COMMANDS. */
export interface PptxStore {
  getState<K extends PptxCommand>(id: K, args?: PptxCommandArgs[K]): PptxCommandState<K>;
  subscribe(listener: () => void): () => void;
  execute<K extends PptxCommand>(id: K, args: PptxCommandArgs[K]): Promise<PptxCommandResult>;
}

/* 2. The editors' DOM -------------------------------------------------------------------------------------------- */

/** The Word editor's markup. */
export const DOCX_DOM = {
  /** The page area: a right click inside belongs to the document (DocxContextMenu). */
  pages: '[data-docx-pages-host], .paged-editor__page',
  /** The header and footer editor, which keeps the editor's own right-click menu (DocxContextMenu). */
  headerFooterEditor: '.hf-inline-editor',
  /** The hidden text input that holds the caret: the Menu key's target (DocxContextMenu) and where Delete is sent (docxKeys). */
  textInput: '.paged-editor__input',
  /** The editor's link bubble, hidden by editorTheme.css; Drift's link pill reads the caret's link from it (LinkTool). */
  linkBubble: '.oox-hyperlink-popup',
  /** The link the bubble shows (its `href` is the link at the caret). */
  linkBubbleHref: '.oox-hyperlink-popup a[href]',
  /** The bubble's Remove link button, which the pill presses (the async API has no unlink command). */
  linkBubbleRemove: '.oox-hyperlink-popup button[title="Remove link"]',
} as const;

/** The key the Word editor deletes the selection on, sent as a keydown and keyup to DOCX_DOM.textInput (docxKeys). */
export const DOCX_DELETE_KEY = { key: 'Delete', code: 'Delete' } as const;

/** The spreadsheet editor's markup. */
export const XLSX_DOM = {
  /** The open cell editor: an entry is being typed, which an autosave would commit half-typed (XlsxPane). */
  cellEditor: '[data-testid="xlsx-cell-editor"]',
  /** The formula bar's input: with the caret in it an entry is being typed too (XlsxPane). */
  formulaInput: '[data-testid="xlsx-formula-input"]',
  /** The cell grid: a right click in it opens Drift's cell menu (XlsxContextMenu). */
  grid: '[data-testid="xlsx-grid"]',
  /** The row and column headers and their corner, inside the grid: they keep the editor's own menus (XlsxContextMenu). */
  headers: '[data-testid="xlsx-column-headers"], [data-testid="xlsx-row-headers"], [data-testid="xlsx-grid-corner"]',
  /** A sheet tab: its text is the sheet's name, `aria-selected="true"` marks the open one, a click opens it (XlsxSheetBar). */
  sheetTab: '[data-testid="xlsx-sheet-tabs"] [role="tab"]',
} as const;

/** The slide editor's markup. */
export const PPTX_DOM = {
  /**
   * A thumbnail in the editor's slide strip: `data-slide-id` names the slide, `aria-label` describes it, `aria-current="page"`
   * marks the open one, its `canvas` is the picture, a click opens it and PPTX_MOVE_KEYS on it move it (PptxSlides, SlideMoveButtons).
   */
  thumb: 'aside button[data-slide-id]',
  /** The strip's button column (Add and Delete slide), where the phone's move buttons are portalled (SlideMoveButtons). */
  stripButtons: 'aside + div',
  /** The slide being edited: a right click on it while an object is selected opens Drift's object menu (PptxContextMenu). */
  slide: '[role="application"]',
} as const;

/** The keys the strip moves the focused thumbnail on, sent as a keydown (PptxSlides, SlideMoveButtons). */
export const PPTX_MOVE_KEYS = {
  earlier: { key: 'ArrowUp', altKey: true },
  later: { key: 'ArrowDown', altKey: true },
} as const;

/* 3. CSS hooks --------------------------------------------------------------------------------------------------- */

/**
 * The editors' markup the CSS files address, by editor (the files say why). Each must match in that editor once the
 * state named in the spec is reached; boContract.test.ts checks every BetterOffice test id and class in the CSS files is
 * named here.
 */
export const CSS_HOOKS = {
  docx: {
    /** editorTheme.css: the Word editor's variables are set on its root. */
    root: '.oox-root',
    /** editorTheme.css: the link bubble is hidden. */
    linkBubble: DOCX_DOM.linkBubble,
  },
  xlsx: {
    /** editorTheme.css: the grid's scroller keeps its own colours. */
    scroll: '[data-testid="xlsx-scroll"]',
    /** editorTheme.css: the cell editor keeps its own colours. */
    cellEditor: XLSX_DOM.cellEditor,
    /** editorTheme.css: the selection and the active cell are coral. */
    selection: '[data-testid="xlsx-selection"]',
    activeCell: '[data-testid="xlsx-active-cell"]',
    selectionFill: '[data-testid="xlsx-selection-fill"]',
    /** XlsxPane.css, xlsxSheets.css: the tab bar's padding and the tabs as pills. */
    sheetTabs: '[data-testid="xlsx-sheet-tabs"]',
    sheetTab: XLSX_DOM.sheetTab,
  },
  pptx: {
    /** editorTheme.css: the slide keeps its own colours. */
    slideCanvas: '[data-testid="pptx-slide-canvas"]',
    /** editorTheme.css: the slide's text mirror keeps its own colours. */
    slideMirror: '[data-testid="pptx-slide-mirror"]',
    /** PptxPane.css: every structural rule starts at the editor's root. */
    editor: '[data-testid="pptx-worker-editor"]',
    /** PptxPane.css: the strip's column, hidden while Drift's pane lists the slides; a row on a phone. */
    stripColumn: '[data-testid="pptx-worker-editor"] div:has(> aside[aria-label="Slides"])',
    /** PptxPane.css: the row of strip and slide, reversed into a column on a phone. */
    slideRow: '[data-testid="pptx-worker-editor"] > div:has(> [role="application"])',
    /** PptxPane.css: a thumbnail's slide number (hidden on a phone) and its picture. */
    thumbNumber: '[data-testid="pptx-worker-editor"] aside > button > span:first-child',
    thumbCanvas: '[data-testid="pptx-worker-editor"] aside canvas',
    /** PptxPane.css: Add and Delete slide after the strip. */
    stripButtons: '[data-testid="pptx-worker-editor"] aside + *',
    /** PptxPane.css: the speaker notes, their label and their caption. */
    notes: '[data-testid="pptx-notes-textarea"]',
    notesLabel: '[data-testid="pptx-worker-editor"] > label:has(> [data-testid="pptx-notes-textarea"])',
    notesCaption: '[data-testid="pptx-worker-editor"] > label:has([data-testid="pptx-notes-textarea"]) > span',
    /** PptxPane.css: the agent-proposals button, hidden on a phone. */
    proposals: '[data-testid="pptx-proposals-button"]',
  },
} as const;
