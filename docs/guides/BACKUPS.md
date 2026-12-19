# Backups: what you have, and how to read it

Drift keeps every file as its exact original bytes, once, in a folder of unnamed files. The names, folders and dates are in a database next to them. This guide explains what a backup holds, how to find one file in it by name, and how to get everything back as ordinary folders. Setup and the PocketBase backup are in [deploy/README.md](../../deploy/README.md#backups).

## What a backup of Drift contains

Everything is in `pb_data`:

| Part | What it holds | Readable without Drift? |
| --- | --- | --- |
| `storage/blobs/<2 hex>/<sha256>` | One whole, unencrypted file per hash: uploads and older versions. The same bytes are stored once, however many names point to them. | The bytes, yes. The names, no. |
| `storage/index/` | **The index**: a plain-text table of contents, one `<workspace id>.tsv` per workspace, and `README.txt`. | Yes, with any text tool. |
| `data.db` | Items (names, folders, dates, trash, versions), users, settings, and the content of pages, task lists, whiteboards, bases, smart folders and albums. | No, SQLite. `drift tree` reads it. |
| `auxiliary.db`, `share_cookie.key`, `.drift-instance` | Logs, the key of public-link cookies, the id of this installation. | Not needed to get your files back. |

Pages, task lists, whiteboards, bases and albums have no file in `blobs/`: their content lives in `data.db`. With the database, `drift tree` writes them as files again. Without it, they are lost, but the index still lists their names.

## The index

Drift rewrites `storage/index/` every night (04:30), once in the background after it starts for any workspace whose index is missing or out of date, and when it stops cleanly, if anything changed (within 5 seconds; if that does not finish, the previous files stay). Yard stops Drift before it takes a backup, so the index in a backup matches the backup. `drift index` writes it by hand.

Each line is one entry: `state kind path blob size modified note`, separated by TABs. Three lines of a workspace's file:

```
live	file	Docs/Taxes/2024.pdf	blobs/3f/3f9a7c0e5d1b6a4c8e2f9b0d7a3c5e1f8b4d6a2c0e9f7b3d5a1c8e4f6b2d0a97	482113	2026-03-02T09:14:55Z	
trash	file	Docs/old budget.xlsx	blobs/b1/b1ae2a737b42ac44ab9f9db0a0a8ed0c648e3925b76571bccfa7a9bdb51bb2ac	20480	2025-11-20T18:02:10Z	2026-11-29T07:45:31Z
version	file	Docs/readme.md	blobs/76/7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed	1204	2026-06-01T10:00:00Z	2026-06-01T10:00:00Z before the rewrite
```

- `state` is `live` (what you see in Drift), `trash` (deleted, still restorable; the note is when it was deleted) or `version` (an older version of a file; the note is the version's time and label).
- `kind` is `file`, `dir` (every folder is listed, so empty ones survive) or `native` (a page, task list, whiteboard, base, smart folder or album; the content is in the database).
- `path` is where the entry lives in the workspace, `/` between folders, with the names WebDAV shows (a page with subpages is one `Name.dpages`).
- `blob` is the stored file, relative to the `storage` folder. Empty for `dir` and `native`.

Next to each file in `index/` (and in `blobs/`) there is a small `<name>.attrs` file: PocketBase's storage keeps the content type and checksum there. Ignore them.

`README.txt` in the same folder explains all columns and carries the shell example below. The format is public: a file starts with the header lines `# drift index v1`, `# workspace:`, `# id:`, `# written:` (RFC 3339, UTC) and `# columns: state kind path blob size modified note`. Readers ignore other `#` lines. Rows are sorted by state (`live`, `trash`, `version`) and then path. In `path` and `note` a backslash, TAB, LF and CR are written `\\`, `\t`, `\n` and `\r`.

The index shows names. It is not a second copy of the files: it costs about 170 bytes per entry (a workspace of 400,000 entries, 266,000 of them files, has a 68 MB index) and takes about 3 seconds to write.

## Restoring one file by hand

You need the `storage` folder and the index, no Drift. Find the line, then copy the blob to where you want it, under the name in `path`:

```sh
cd /restored/pb_data/storage
grep -h 'Taxes/2024' index/*.tsv
# live	file	Docs/Taxes/2024.pdf	blobs/3f/3f9a...	482113	...
cp blobs/3f/3f9a7c0e... ~/2024.pdf
```

To rebuild every live file of one workspace as folders, `README.txt` holds a short script that needs only `sh`, `awk`, `mkdir`, `dirname` and `cp`:

```sh
cd /restored/pb_data/storage
sh rebuild.sh . index/<workspace id>.tsv /where/to/put/it    # rebuild.sh is the script in README.txt
```

It skips names that contain a backslash (and says so) and does not rebuild native items. `drift tree` does both.

## `drift tree`: everything back as folders

`drift tree` is part of the same program (`drift`). It needs no running Drift, no account and no network, and it never writes to the data folder you give it.

```
drift tree --data <pb_data folder> --out <folder> [--workspace <name or id>] [--path <folder inside it>] [--trash] [--link] [--from-index] [--dry-run]
```

It writes one folder per workspace under `--out`, with the same content as "Download everything" in Settings, Storage: folders (empty ones too), files as they were uploaded, pages, task lists, whiteboards, bases and albums as their package files, and `tasks.csv`. Files and folders carry their modified times. `--out` must not exist or be empty.

With Docker (no local install; the data is mounted read-only):

```sh
docker run --rm -v /restored/pb_data:/data:ro -v /restore-here:/out <image> tree --data /data --out /out
```

Set `TMPDIR` when the temporary folder is small: a copy of `data.db` goes there (and is removed at the end).

How it works: with `data.db` present, it copies the database (and any `-wal` and `-shm` file) to a temporary folder, lets the migrations of this version run on that copy, so a backup from an older Drift works with a newer program, reads the stored files from the original `storage` folder, and walks the workspace with the same code as the export zip. The original is only read.

### Common cases

**One file deleted months ago, from a restored backup.** Restore the backup somewhere, then:

```sh
drift tree --data /restored/pb_data --out /tmp/old --workspace Family --path "Documents/Taxes" --trash
```

`--path` limits the output to one folder of the workspace (the path is kept: `/tmp/old/Family/Documents/Taxes/...`), and `--trash` also writes what was in the trash then, under `Family (trash)/`. Older versions of a file are in the index (`state` `version`); copy them by hand as above.

**The system disk died; only the files disk survived.** There is no `data.db`, only `storage/`. `drift tree` notices and reads the index instead (or pass `--from-index`):

```sh
drift tree --data /mnt/files-disk --out /restore-here
```

`--data` is the folder that contains `storage/`; a files disk that holds only the contents of `storage` (its top level has `blobs/` and `index/`) can be given as it is. You get files and folders. Pages, task lists, whiteboards, bases and albums need the database; the summary lists them by name ("needs the database"). The index is as old as the last night or the last clean stop.

**Everything as plain folders, to keep or move.** `drift tree --data <pb_data> --out <folder>` on the live data folder works too (it copies the database, so a running Drift is not disturbed), but a database copied while Drift writes can be caught between two writes: use a stopped container or a backup.

**Instantly, without using space: `--link`.** Instead of copying, `--link` makes hard links to the stored files. It takes seconds for any size and uses no extra space, and it marks the links read-only (`0444`). Be aware:

- A linked file **is** the stored file (same bytes, same inode). Never edit, overwrite or move onto it; if you want to change a file, copy it first.
- The link carries the stored file's own date, not the date shown in Drift (changing it would change the stored file).
- `--out` must be on the same filesystem as the `storage` folder; if not, `drift tree` stops and says to drop `--link`.
- Deleting the storage folder does not delete linked files; deleting a linked file does not delete the stored one. Native items and `tasks.csv` are generated, so they are real files.

`--dry-run` lists what would be written and writes nothing.

Exit code: 0 when everything was written, 1 when something was skipped because of an error (a stored file is missing, for example; the summary says which and why), 2 when it could not run (bad flags, no data, a non-empty `--out`).

## Putting chosen files back under Yard

When Yard runs Drift, Yard reads the index out of a restore point and lets you pick files by name. Besides copying them to a folder on the box, it can put them straight back into Drift: each file is created in its original folder (missing folders are made), and a file that is already there with the same content is left alone. A different file with that name is never replaced; the restored one gets a name like `Report (2).pdf`. Only plain files come back this way; pages, task lists, whiteboards, bases and albums come back with a restore of all of Drift, and older versions of a file are not restored one by one. Contract: [api/suite-restore.md](../api/suite-restore.md).

## What is not covered

- **Notes, task lists, whiteboards, bases and albums need the database** (`data.db`) or a PocketBase backup that includes it. The index lists their names only. Back up `data.db` as well as the files: use PocketBase's backup or stop Drift while copying.
- **Page history, comments, shares, app passwords, people and photo analysis** are in the database; `drift tree` does not write them.
- **S3 storage.** With S3 the index is written into the bucket as `index/<id>.tsv` through the same storage connection as the files, so the bucket carries it. `drift tree` reads local folders: sync the bucket to a folder first (for example with rclone) and give that folder as `<data>/storage`. Drift's S3 storage is not tested against a real bucket yet.
- **Files shared by several workspaces** are stored once; the index of each workspace names the same blob.
- The index shows the state at the last write; a file added after it appears at the next one.
