# Product

What each part of Drift does. [architecture.md](architecture.md) explains how it is built, [known-issues.md](known-issues.md) lists known faults, and [limitations.md](limitations.md) what is not supported.

Drift is a workspace where everything is a file. A workspace is a tree of folders and files. Some files are *native* (pages, task lists, whiteboards, bases, smart folders, albums) and have their own editors. Pages, Tasks, Whiteboards and Bases are views over that one tree.

## Navigation

- **Rail and pane.** The rail holds Search, the inbox, Drive, Photos, Pages, Tasks, Whiteboards, Bases and any pinned smart folders; at its foot are the app switcher (when Yard lists other installed apps), Settings and the account menu with the workspaces. The pane beside it shows the folder tree of the active section, trimmed to the folders that hold its type. ⌘\ hides the pane, ⌘⇧\ gives the open item the full window. Between 768 and 1100 px the pane floats over the content.
- **Home** shows a greeting with the day's facts, the journal, a small clay desk that reflects the time, the sync state and the tasks due today, and "Jump back in" with live previews of recent items. Its field searches and creates: `task Buy milk` adds a task, `page Meeting notes` makes a page.
- **Command palette** (⌘K) is the one search. It has scopes (All, Files, Photos, Pages, Tasks, People, Commands), turns words such as "pdf from Mila last week" into filter chips, shows a preview, runs commands and creates items from the typed name. A search can be limited to the open folder or saved as a smart folder.
- **Quick Look** (Space) previews any item and steps through its neighbours. Photos zoom up to 800 % where 100 % is one pixel of the original on one screen pixel; PDFs have page, zoom, thumbnails and text search; videos and audio play in place. Info shows the same card as the side panel.
- **Creating.** The + asks where the new item goes (inside this page, here, a recent place, or another folder) and then what. A toast says where it went and offers to change it. Holding + repeats the last choice.
- **Links.** Every item has the address `/i/<id>`. Native extensions such as `.dpage` show only in Drive's file views, over WebDAV and in downloads.
- **Sync dot.** One dot beside the title says whether everything is saved, changes are waiting, the device is offline or something failed.

## Drive

- **Browsing.** List, Grid and Visual modes, sorting by name, date, size or kind, filter chips with counts, tags with colors, folder colors and icons, a folder description, and Recent, Starred, Shared, Activity and Duplicates views. Names sort naturally (f2 before f10).
- **Selecting and acting.** Click, Shift, Cmd, box selection and select-all; drag and drop onto folders, tree rows, breadcrumbs and albums (Alt copies); cut, copy and paste; keyboard shortcuts listed under `?`. Delete, move, rename and copy can be undone with ⌘Z while their toast shows.
- **Uploading.** Button, drop, paste and whole folders. Large files upload resumably. Everything can be paused, resumed, retried or cancelled at once, and the tray says how much is left and for how long. The queue survives a reload, a closed tab and a server that restarts, with the same counts. Files the folder has already are recognised before anything is sent and skipped; a photo recognised that way gets its date when it lacked one. A name conflict asks to keep both, replace (as a new version) or skip. A quota check runs first.
- **Downloading.** One file with range support; several items or a folder as a streamed zip. Native items download as packages.
- **Versions.** Every replaced upload and every save is a version. Versions can be previewed, compared, labelled (kept forever), downloaded and restored; a restore adds a new version. Retention is set per workspace (by default the newest 20 or 30 days, whichever keeps more).
- **Trash.** Deleting moves the whole subtree to the trash for 30 days. Restoring puts items back in their place, with name conflicts handled. The trash counts towards the storage; Settings, Storage shows how much it holds and empties it, and the space of what you delete for good comes free within minutes.
- **Editing files.** Text, code and Markdown files open in a code editor that warns when someone else saved first. Photos open in the photo editor, Office files in the document editor. Archives can be made and extracted, with path and size limits.
- **Activity.** Per item and per workspace, with bursts combined ("uploaded 240 files").
- **Info panel.** Preview, people, photo details, tags, backlinks, versions and activity of the selected or open item.
- **Linked folders.** Folders of the server's own disk named in `DRIFT_LINKED` show read-only next to the Drive root. Files open, search and copy into Drive, but cannot be changed or shared. The workspace owner chooses who sees each folder. See [api/linked.md](api/linked.md).

### Previews

Thumbnails and previews are made without external tools.

| Kind | Types |
| --- | --- |
| Images | JPEG, PNG, GIF, WebP, AVIF, BMP, TIFF, SVG, HEIC/HEIF, camera raw through the embedded preview (CR2, CR3, NEF, ARW, DNG, ORF, RW2, RAF, PEF, SRW) |
| Documents | PDF, DOCX, XLSX, ODS, CSV/TSV, Markdown; ODT, ODP and PPTX as an outline with the embedded thumbnail |
| Text | Plain text, JSON, source code in about 25 languages |
| Media | Video, audio (tags, cover, waveform), EPUB |
| Other | Zip and similar archives (listing), CBZ comics, STL and 3MF models up to 100 MB |

Untrusted content never executes: SVG, Markdown HTML and EPUB chapters are sanitized or sandboxed, and archive entries are checked for path traversal.

## Photos

- **Timeline.** Photos and videos by the local time where they were taken, grouped by years, months or days, with five photo sizes, a date scrubber, filters (Favorites, Videos, Screenshots, Places, No location) and search by place, camera, month or file name.
- **Folders in Photos.** The workspace owner chooses which folders Photos shows; by default the root folder named Photos. Albums, Duplicates, Drive and search are not limited by this choice.
- **Places and map.** Positions are read from the files and named offline from Natural Earth and GeoNames data. The map shows clusters that open as a sheet of photos; photos without a position can be given one. The server owner can install an extra pack of place names, connect a self-hosted Nominatim or Photon for streets and landmarks, and choose OpenStreetMap or an offline outline as the background.
- **People.** Off by default. With [Compass](#ai-through-compass) connected, Drift finds faces, suggests groups to name, asks about uncertain matches and lists each person's photos. People who are pictured together are kept apart, also when they look alike, and a wrong match is taken back as more photos come in. Face data stays on your servers, is not synced to devices or exported, and is deleted when People is turned off.
- **Albums.** Manual albums hold references, never copies; smart albums follow rules such as "Person is Ana" and "taken in 2025". Albums can be grouped in folders.
- **Memories.** On this day, trips and monthly highlights, made on the server without machine learning. They open as stories and can be hidden or saved as albums.
- **Live photos, motion photos and bursts** show as one tile. Live and motion photos play in place; a burst offers "Make cover" and "Keep only this".
- **Duplicates.** Identical files, re-saved copies of one picture, and similar shots taken close together. Keeping one copy moves the favorites and album places of the others to it.
- **Wide-gamut and HDR photos** show as an sRGB rendition; HDR10 and HLG pictures are tone mapped.
- **Photo editor.** Light, color (white balance, mixer, grading wheels), curves, effects (clarity, dehaze, grain, halation, bloom, vignette), crop and straighten, heal and clone, and masks (gradients, brush, luminance and color ranges). Editing is non-destructive: the recipe is kept with the photo, Done saves a full-size rendition as a new version, and the original can always be restored. HEIC, AVIF and raw edits save as JPEG.
- **Looks.** 18 film looks and 9 creative looks, converted from the MIT-licensed [EmulsionPresets](https://github.com/peva3/EmulsionPresets). A look sets the editor's own controls, so every value stays visible and can be changed. Edits can be copied to other photos and saved as personal presets.

## Pages

A block editor with headings, lists, to-dos, callouts, quotes, code, toggles, dividers, columns, tables, a table of contents, images, bookmarks, tags and embeds of any other item.

- **Page tree.** A page can hold subpages. The Pages view shows the whole tree; Drive shows only the outermost page. The list of subpages can be searched, sorted, grouped and filtered, and hidden from the sidebar.
- **Title and properties.** The file name is the title. A page can have an icon, a cover (a color wave, an image or an Unsplash photo when an access key is set), and tags. A heading outline and the pages that link here show beside the text.
- **Writing.** Markdown shortcuts (`# `, `- `, `[] `, ```` ``` ````), a `/` menu for blocks, `@` or `[[` to link or create an item, `#` to add a tag. Selections run across blocks. Pasted Markdown becomes blocks; plain text stays text.
- **Tables.** Header row, cell colors, resizing, and TSV copy and paste. A table can be converted into a base.
- **Images and files.** An inline image can be saved as a file in Drive and back.
- **Saving.** Edits save as you type, with a local draft so closing the tab loses nothing. Edits by several people or devices merge block by block, also after working offline. Carets and selections of other people show with their name.
- **Versions.** Snapshots with preview, comparison, names and restore. Restoring saves the current page first.
- **Find and export.** Find in page (Ctrl/Cmd+F) and "Export as Markdown".
- **Pages home and journal.** Templates, recent pages, and a daily journal page with a streak and arrows to the previous and next entry.

## Tasks

Every task belongs to one task list (`.dtasks`). `Inbox.dtasks` always exists.

- **Tasks** have a priority, a due date with an optional time, a length, recurrence, tags, subtasks, assignees, notes, and links to any item.
- **Quick add** reads dates, times, lengths, priorities, people, lists, sections and repeats from what you type: `Call Sam tomorrow 3pm for 30m p1 #errands`. Unread words that look like a date are named under the field. Pasting several lines adds several tasks.
- **Today** is an agenda: the tasks due today beside a schedule of the timed ones. Dragging a task onto the schedule gives it a time; a block's edge sets its length. Overdue tasks can be moved to today in one step.
- **Upcoming** groups tasks by day with a week strip, shows the week's done and slipped tasks, and the **Logbook** lists what was completed.
- **Views.** Lists and boards with grouping, sorting and filters that can be saved as views; saved views follow the person to other devices. Task lists can have sections.
- **Keyboard and bulk edits.** J/K to move, X to complete, T and W for dates, 1 to 3 for priority, and more under `?`. A selection can be rescheduled, tagged, assigned, moved or completed with one Undo.
- **Working together.** Changes by others show as they arrive. When someone else changes a field you are typing in, you choose theirs or yours.
- **Focus.** A full-screen timer on one task, with breaks and the next task.

## Working with others

A workspace has an owner, admins and members; every member sees everything in it. Avatars show who else has an item open. Drive lists and the Info panel show who last changed an item.

## Whiteboards

`.dboard` files drawn with Excalidraw: shapes, arrows, drawing, text, sticky notes and images, six templates, a minimap, find, export, named cursors of collaborators, versions with restore, and embeds in pages.

## Bases

`.dbase` files are record databases of up to 100,000 rows.

- **Fields.** Text, number, currency, percent, checkbox, select, status, multi-select, date (one day or a from–to range, set with the End date toggle in the grid and the record panel; `A to B` typed or pasted reads as a range), rating, progress, URL, e-mail, phone, member, attachment, relation, lookup, rollup, formula (about 95 functions), auto-number, created and edited time and person, page and item links. Changing a field's type shows a preview first, and cells that do not fit keep their text.
- **Views.** Grid, kanban, gallery, calendar, timeline, form, chart, pivot and dashboard, each with its own filters, sorts, groups and colors. A view can be locked.
- **Grid.** Works like a spreadsheet: arrows, Tab and Enter move, typing starts an entry that Tab, Enter or an arrow saves, Tab on the last cell or a click on the empty lines below adds a record; ranges, copy and paste with Excel, fill handle, find and replace, grouped rows with sums, sub-rows, frozen columns, conditional colors. Undo never overwrites a collaborator's later change.
- **Calendar and kanban.** Several date fields as layers with an hour grid; columns by option, person or date bucket, swimlanes and WIP limits.
- **Charts and pivots** are computed on the server over every row, with drill-down, "View as table", and PNG, SVG or XLSX export.
- **Forms** can be published under a link for people without an account. Questions can depend on earlier answers; the server checks every answer and limits responses.
- **Records** open in the side panel with their fields, tasks, comments and history. Comments can mention people, who are notified in the inbox.
- **Import and export.** CSV, TSV, JSON, XLSX, XLS and ODS come in through a wizard with mapping, type detection, updates of matching records and Undo. Several sheets can become linked bases. Export to CSV, TSV, JSON and XLSX.
- **In pages.** `/base` embeds any view. "Make available offline" keeps up to 50,000 rows on the device.

## Smart folders

A `.dsmart` item is a saved question over the workspace: tags, kind, location, size, dates, starred, opened, text and place. Rules are built by hand or typed as a sentence ("pdfs tagged invoice from last month"). Results are live and computed for the person who looks. A smart folder can also list records from several bases ("every row assigned to me that is due this week"), be pinned to the rail, be embedded in a page, and tag or star what is dropped on it. It does not look inside task lists; saved task views do that.

## Search

Search covers names, text inside PDFs, Word and text files, page text, tasks, records of bases, and the place, camera and date of photos. Names on the device answer at once, the server's results follow.

## Sharing and access

- **Public links** to a file, folder or page: view only or download, with password, expiry and download limit. The address is shown once.
- **File requests** are upload-only links into a folder.
- **WebDAV** at `/dav/<workspaceId>/` with app passwords, for Finder, Explorer, rclone and phone file apps. See [guides/WEBDAV.md](guides/WEBDAV.md).
- **Phones.** Settings links a phone with a QR code and lists, renames and revokes linked phones. The Android app, [drift-mobile](https://github.com/jessevl/drift-mobile), backs up the phone's photos and videos to Drift in the background. It copies the original files, resumes interrupted uploads and never deletes anything.
- **Offline.** Drift installs as an app and works offline: pages, tasks, whiteboards, bases and the folder tree are on the device, and files marked "Available offline" are kept too. Changes queue and are sent later; a change the server refuses is listed with the reason, Retry and Discard.

## Office editing

Word, Excel and PowerPoint files (`.docx`, `.xlsx`, `.pptx`) open in a built-in editor that runs in the browser as WebAssembly; nothing needs to be installed. It saves by itself and keeps one version per editing session. While a file is open it is locked: others open it read-only and can make a copy. Word has styles, tables, images, comments and suggestions; Excel has formulas, formats, sorting and several sheets; PowerPoint has slides, shapes, notes and Present. OpenDocument and older Office formats have previews only. See [guides/OFFICE.md](guides/OFFICE.md) and [api/office.md](api/office.md).

## AI through Compass

All AI helpers run on [Compass](https://github.com/jessevl/compass), a self-hosted AI server, and all are optional: without it they are not shown. Text written by AI carries a mark until a person accepts it, and nothing changes without that. Each person can hide AI text, and the server owner can switch off each helper. The contract is in [api/compass.md](api/compass.md).

- Find photos by what they show.
- Search by meaning, below the exact matches.
- A line that says what a PDF or Word file is, and a better name when the current one looks machine-made.
- Rewrite, translate, summarize, continue, or turn page text into a list, to-dos or a table, always shown before it is applied.
- Suggest tasks from page text or a long paste.
- Find the faces for People.

## Settings and sign-in

- **Sign-in** is by e-mail and password. Sign-up is closed by default; the workspace owner adds people. Run under [Yard](https://github.com/jessevl/yard), people sign in with their Yard account, and names, passwords and members are managed there.
- **Settings** has pages for the person (profile, appearance, focus timer, keyboard), the workspace (members, storage, photos, documents, import) and the server (sign-in and security, phones and apps, Compass). Storage shows usage by kind and the largest files, sets version retention and downloads the whole workspace as a zip.

## Importing

Markdown files and folders import into pages from Settings. `drift import-planneer` on the server imports a Planneer database; see [guides/IMPORT_FROM_PLANNEER.md](guides/IMPORT_FROM_PLANNEER.md).
