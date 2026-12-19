# Known issues

Faults a user can run into. What Drift does not support is in [limitations.md](limitations.md). Delete an entry in the change that fixes it.

## Drive and Photos

- Moving or restoring from the trash a folder with about 100,000 items takes two to three seconds.
- Holding a dragged item over a folder until it opens, then dropping it on a busy machine, can leave the item where it was. Drop it again.
- When a name conflict is resolved by a move that waited offline, Undo puts the item back in its folder but not under its old name.
- An album whose cover is moved to the trash as a duplicate keeps an empty cover until you set another one.
- A folder renamed to "Photos" over WebDAV is not used as the default Photos folder until the folder settings are saved or another folder changes.
- On the map, clusters close together can overlap and hide each other.

## Pages

- Find in page does not find a phrase that is split by bold text or a link.
- A mention written while offline is saved, but the person is not notified.

## Tasks

- Dragging a task in Upcoming while changes from another device arrive can move a different task. Undo restores it.

## Bases

- Undoing the deletion of a field brings the field back, but cells changed in the meantime stay empty.
- Renaming a field breaks formulas in other bases that read it by name after a dot (`o.Amount`).
- A lookup keeps the old result type after the field it reads changes type in another base, until its own base is edited.

## Office editing

These come from the embedded document engines.

- Word: a comment on a range of text stays in the saved file but loses its place.
- Word: typing inside a table of contents can damage its page numbers.
- Excel: sorting moves values and formulas but leaves fill colors and number formats in place.
- Documents with features the engines do not know (charts, SmartArt, pivot tables, macros) can lose them when saved. Keep the version from before the first edit.
