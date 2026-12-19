# Not supported

What you might expect from Drift and will not find. Plans are in [roadmap.md](roadmap.md), faults in [known-issues.md](known-issues.md).

## Sharing and access

- Permissions per folder: every member sees the whole workspace.
- Public links to albums, smart folders, and the content of task lists, whiteboards and bases (their links show a card).
- Passkeys, and password reset by e-mail. The person who runs the server resets a password.
- Ending a removed phone's current session at once: its token can work for up to an hour.

## Files

- Changing or sharing files in linked folders.
- Several people editing one Office file at the same time, or editing one offline.
- Editing OpenDocument files, PDFs, and the older `.doc`, `.xls` and `.ppt` formats.

## Photos

- HDR output: HDR photos show and are edited as SDR, and the wide gamut of HEIC, AVIF and raw photos is reduced to sRGB in the editor.
- Raw development: raw photos are edited from the preview embedded in the file.
- Finding faces, and photos by what they show, without a [Compass](api/compass.md) server.

## Bases

- More than 100,000 rows in one base. Above 5,000 rows a base loads in parts and needs the server for a full search.
- Passwords on public forms, and form attachments over 100 MB.

## Phones and backups

- An iOS app. The Android app backs up photos; it does not sync deletions.
- Phone backup through Yard's sign-in page: it needs a direct way to Drift, such as the home network or a VPN.
- Restoring pages, task lists, whiteboards, bases or albums one by one from a Yard backup. They come back with a restore of all of Drift; plain files can be restored one by one.
