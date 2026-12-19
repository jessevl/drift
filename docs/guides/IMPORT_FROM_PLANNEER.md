# Import a Planneer workspace into Drift

One command moves a Planneer workspace into a new Drift workspace: pages, task lists and tasks, whiteboards, images, PDFs and covers, with their links. The import only reads Planneer's data; it never changes it. Nothing is written to your existing Drift workspaces either: the result is a new workspace that you can look over, keep, or delete.

## Before you start

1. **Find Planneer's data directory.** It is the `pb_data` folder that holds `data.db` and a `storage/` folder (in Docker, the volume mounted at `/app/pb_data`).
2. **Make a copy of it if Planneer is still running.** The importer opens `data.db` read-only, so a running Planneer is fine, but a copy guarantees a stable snapshot.
3. **Sign up in Drift first.** The importer needs the Drift user who will own the new workspace (`--user`, the email address of the account).
4. Run the command on the Drift server, with the same data directory Drift uses (`--dir`, default `pb_data` next to the binary). It is safest to stop Drift while it runs: both would write to the same database.

## Steps

**1. Rehearse with a dry run.** It reads, converts and writes nothing, then prints the report.

```sh
./drift import-planneer --source /path/to/planneer/pb_data --user you@example.com --dry-run
```

In Docker, run the same command in a throwaway container with Drift's volume and the Planneer data mounted read-only (the Planneer files must be readable by user 10001, which runs Drift in the image):

```sh
docker run --rm -v drift-data:/app/pb_data -v /path/to/planneer/pb_data:/planneer:ro drift \
  import-planneer --source /planneer --user you@example.com --dry-run
```

**2. Read the report** (see below). Fix what you want to fix in Planneer, or accept it.

**3. Import for real.** The same command without `--dry-run`. Add `--report import-report.md` to keep the report in a file.

```sh
./drift import-planneer --source /path/to/planneer/pb_data --user you@example.com --workspace "Planneer" --report import-report.md
```

**4. Open Drift.** The new workspace is in the workspace menu (the workspace switcher at the foot of the rail). Look at Pages, Tasks and a few pages with images, then keep using it for a day before you switch over.

### Options

| Option | Meaning |
| --- | --- |
| `--source` | Planneer's `pb_data` directory (required). |
| `--user` | Email of the Drift user who owns the new workspace (required). |
| `--workspace` | Name of the new Drift workspace. Default: the Planneer workspace's name. |
| `--source-workspace` | Id or name of the Planneer workspace, when the source holds more than one. With several and no choice, the command lists them and stops. |
| `--dry-run` | Print the report and write nothing. |
| `--report` | Also write the report to this file. |

Importing is always into a **new** workspace. Run it again and you get another one; delete the old one from its settings if you do not want it.

If something goes wrong in the middle (a full disk, a file that cannot be stored), the new workspace is removed again, so you never end up with half an import. Individual pages that cannot be converted are not an error: they are listed under "Failed" in the report and the rest imports.

## What changes

| In Planneer | In Drift |
| --- | --- |
| Notes and collections | Pages (`.dpage`). Collections keep their children view, with the page above or below it. |
| A page with subpages | One page that holds its subpages (a "page folder", shown as `Name.dpages`). Only pages live inside one. |
| Task boards (task-view pages) | Task lists (`.dtasks`) with their sections, view and saved views. A written description on a board becomes a note called "<Board> notes" next to it. |
| Tasks | Tasks in their list. A task with no list, or whose list is a note, goes to `Tasks/Inbox.dtasks`. |
| Daily notes | `Pages/Journal/YYYY-MM-DD.dpage`. |
| Where things go | Notes under `Pages`, task boards under `Tasks`. |
| A task board or a whiteboard inside a page | Next to the outermost page that holds it, because a page folder holds only pages. Each one is listed in the report. |
| Excalidraw drawings in a page | A whiteboard file (`.dboard`) next to the page, and an embed block where the drawing was. Images inside the drawing become stored assets. |
| Images, PDFs and covers | Stored once each (identical files are shared) and referenced from the page. Cover gradients become the closest of Drift's named gradients. |
| Links between pages | Kept: pages keep their ids. A link to a task points to the task list that holds the task. |
| Names | Unique within a folder. A second "Meeting notes" becomes "Meeting notes (2)". Slashes in titles become dashes. |
| Dates | Created and modified times are kept. |
| Pins | Kept as your pins, when the Planneer data still has them. |

What is **not** carried over: BOOX fields and the read-only flag, scribble drawings (Drift has no scribble block), transcription timing (the transcript text stays as a paragraph), task assignees (Planneer users are not Drift users), the sidebar's expanded state, and blocks Drift's editor does not know (their text stays as a paragraph).

Ids: every Planneer id is kept when it is valid and free. The only time one changes is when it is already taken in your Drift database (for example when you import the same source twice); links are rewritten to the new ids and the report lists each change.

## How to read the report

The report is Markdown: counts first, then one section per kind of thing that needs your eye. An empty section says "None."

- **Counts.** What the source held (notes, collections, boards, daily notes, tasks, whiteboard blocks, image and attachment files, covers) next to what was created. Every page, task, file, cover and whiteboard in the source is in one of these numbers, or in a section below.
- **Renamed.** Items whose name changed and why (a clash in the folder, or characters that are not allowed in names).
- **Moved next to their page folder.** Task lists and whiteboards that were inside a page, with where they are now.
- **Changed ids.** Only after a repeated import into one database.
- **Conversions.** What was translated, with how many times: kanban to board, tasks links to list links, transcription to paragraph, and so on.
- **Tasks put in the Inbox.** Tasks that had no list to go to, and why.
- **Skipped.** Things left out on purpose: scribbles and empty whiteboard blocks, with the page and block.
- **Attachments no block uses.** Files attached to a page that no block shows. They are not imported.
- **Unresolved links.** Links in the source that pointed to something that no longer exists in Planneer. They stay as they were and open nothing.
- **Failed.** Pages that could not be converted (for example content that is not valid JSON, so the page is created empty), with the reason. Look at these first.

The report is the same for a dry run and the real run, so you can review it before anything is written. Re-running it against the same source and an empty database gives the same structure and the same report.

After the import the counters of the new workspace are checked against a full recount, search is ready, and image thumbnails are queued (they appear a moment after Drift starts serving).

## Importing Markdown files

For notes that live in files, not in Planneer: Settings, Import, then **Choose Markdown files** or **Choose a folder**. Each `.md`, `.markdown` or `.txt` file becomes a page in your Pages folder; folders stay folders. A folder with a `README.md` or `index.md` (or a file named like the folder) becomes one page that holds the rest of the folder as subpages. Headings, lists, to-dos, quotes, dividers, bold, italic, code and strikethrough are converted; code blocks become code-marked paragraphs, and links show as "label (address)". Images and tables are not converted. Files that are not Markdown are left out, and the dialog says how many.
