# Editing documents

Drift edits Word, Excel and PowerPoint files (`.docx`, `.xlsx`, `.pptx`) in the browser with its built-in editor, with nothing to install or configure: the editors run as WebAssembly in the page (BetterOffice) and save back to Drift. It is the only document editor.

## Open, edit, save

- **Open:** double click a Word, Excel or PowerPoint file (or select it and press Enter), Edit in Quick Look or the file view, Open in editor in the item menu, or New > Document, Spreadsheet or Presentation. The editor fills the stage under Drift's bar, with the format's tools in a row below it; the breadcrumb takes you back. Space still shows the file in Quick Look. The first open downloads the editor (about 6.8 MB for Word, 2.3 MB for Excel, 3.4 MB for PowerPoint, compressed); later opens come from the browser's cache.
- **Save:** automatic, about 3 seconds after you stop typing; Ctrl/Cmd+S saves at once, and leaving saves first. The bar says Saving and Saved. If a save fails the bar says "Could not save" with Try again, and leaving asks first. If someone changed the file before you opened it for editing, the bar says "Changed elsewhere" with Save as copy and Overwrite.
- **Versions:** one editing session leaves **one** version, labelled "Edited in the document editor"; closing the editor or 30 minutes after the first save ends the session. Editor versions expire with the workspace's version retention like any other; give one a label in the version history to keep it.
- **Tools:** each format's tools are one row under the bar, in Drift's icons and menus (styles and fonts drawn in their own look, colours in one picker, the tools without room in More tools). What you select gets its own pill over the document: a Word table (rows and columns, merge, cell fill, borders, table styles, more), a Word picture (text wrapping, rotate and flip, position, properties, delete), a Word link (copy, edit, remove), a PowerPoint shape (fill, border colour and width, corner radius, adjustment, arrange). Right-click menus are Drift's too: Word's text, Excel's cells and sheet tabs, PowerPoint's objects and slides.
- **Word:** Ctrl/Cmd+F or +H opens the find card (match case, previous and next, replace and replace all). Comment (on the row, Insert, or the text's menu) comments on the selection. The side panel adds Outline (the headings; a click goes there) and Comments (each comment with its replies, Reply and Resolve, and the review buttons: previous and next change, accept, reject, accept all) next to Info. More tools also has the ruler and page setup. Headers and footers open by double-clicking the top or bottom of a page.
- **Excel:** the sheet tabs sit at the bottom as pills, with All sheets (≡) and + at their left; a tab's menu renames, inserts, deletes and moves sheets, and Turn into a base… opens Bases' import with that sheet chosen (it reads the last saved version). The status line shows the sum, average and count of the selected cells. Freezing and unhiding are in the row and column header menus.
- **PowerPoint:** on a desktop the section pane becomes Slides: the thumbnails (click to open; Alt+Up and Down move a slide, Delete deletes it, the right-click menu adds, duplicates, moves and deletes) and a + for a new slide. More tools switches the speaker notes and the slide pane. On a phone the slides run in a strip under the slide.
- **Appearance:** the toolbars and panels follow the app's light or dark theme and switch without a reload; the page, the sheet grid and the slides keep the document's own colours.

## One person at a time

While a file is open the editor holds a lock on it, so uploads that replace the file, WebDAV writes and version restores are refused with "Being edited in the document editor by NAME", and Drive shows an "Editing" chip on the file. Anyone else who opens it, or you in a second window, gets it read-only: the bar names who is editing, and Make a copy saves a copy next to it and opens that. The lock is renewed every 30 seconds and released when the editor closes; if the tab dies it lapses within two minutes. A file a desktop client has locked over WebDAV opens read-only too. Without a connection the editor opens read-only, since nothing could be saved.

Two people cannot edit one document at the same time; there is no live co-editing.

## Other formats

OpenDocument files (`.odt`, `.ods`, `.odp`), older Office files (`.doc`, `.xls`, `.ppt`) and PDF are not edited in Drift. They keep their previews (the slides of an `.odp` as an outline, an `.odt`'s text, the sheets of an `.ods` or `.xls`, the PDF viewer; `.doc` and `.ppt` show their card) and can be downloaded, edited in a desktop app and uploaded again, or edited in place over WebDAV. See [limitations](../limitations.md).

## Updating BetterOffice

Drift pins `@betteroffice/docx-react`, `xlsx-react` and `pptx-react` (0.6.1) exactly, and leans on them beyond their types: command ids, a few reaches into the editors' own markup, and CSS that matches their inline colours. All of it is listed in `frontend/src/items/office/builtin/boContract.ts`, which the office code imports. To update:

1. Bump the three packages together (exact versions, a release at least two weeks old), `npm install`, commit the lockfile.
2. `make check`. A command id the new version renamed or dropped fails the typecheck in `boContract.ts`; `boContract.test.ts` fails if a CSS file addresses editor markup the contract does not list.
3. `npm run build`, then run the office specs with your own ports: `E2E_BACKEND_PORT=<port> E2E_WORKERS=1 npx playwright test e2e/office-contract.spec.ts e2e/office-editor.spec.ts e2e/builtin-office-save.spec.ts e2e/office-formulas.spec.ts --project=chromium --workers=1`.
4. Open a Word document, a workbook and a deck in light and in dark: the tool rows, pills, menus, the formula bar and sheet tabs, the slide list and strip, notes and the editors' own dialogs (Excel's Find, Word's link dialog).

`office-contract.spec.ts` opens a real document of each kind (`e2e/fixtures/office/`) and checks that every command id in the contract is in that editor's registry, that every DOM constant and CSS hook resolves (and that the synthetic Delete and Alt+Arrow keys still act), and that the inline colours `editorTheme.css` remaps still occur in the rendered editors. A failure names the constant: find what the new version does instead (its types, its markup in the browser's inspector, or its bundle in `node_modules/@betteroffice`), change the constant and the code that uses it if the behaviour moved, and run the spec again. Colours the spec cannot reach are in its `UNREACHED` list with the reason; they are only checked to still exist in the editors' code, so look at them by hand in step 4. A command the registry has but reports unsupported (`KNOWN_UNSUPPORTED`, Word's table of contents) fails the spec once the new version supports it: take it off the list.
