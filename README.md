<p align="center"><img src="frontend/public/icons/app-icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">Drift</h1>

<p align="center"><b>Your files, photos, pages and tasks, on your own server.</b></p>

<p align="center">
  <a href="https://github.com/jessevl/drift/actions/workflows/check.yml"><img src="https://github.com/jessevl/drift/actions/workflows/check.yml/badge.svg" alt="Checks"></a>
  <a href="https://github.com/jessevl/drift/releases/latest"><img src="https://img.shields.io/github/v/release/jessevl/drift?color=C24F3B" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-6F6A64" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/jessevl/yard"><img src="https://img.shields.io/badge/part%20of-Yard%20suite-E8705F" alt="Part of the Yard suite"></a>
</p>

Drift keeps everything you make and keep in one fast folder tree: documents and photos, pages and task lists, whiteboards and databases. It works offline, syncs across your devices and speaks WebDAV, so your files stay files. One container, your server, your data.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/photos-dark.webp"><img src="docs/screenshots/photos.webp" alt="The photo timeline, with days, places and albums"></picture>

<a href="https://github.com/jessevl/yard"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/yard-dark.webp"><img src="docs/images/yard.webp" alt="Part of the Yard suite. Drift runs on its own, and is at its best inside Yard: one install, one sign-in for the household, backups, your own domain and updates. Get Yard."></picture></a>

## Highlights

### Photos, with places, people and memories

A timeline of every photo and video, places on a map, people recognised on your own server, and memories like *On this day*. You choose which folders Photos shows, and the [Android app](https://github.com/jessevl/drift-mobile) backs up your phone to them.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/map-dark.webp"><img src="docs/screenshots/map.webp" alt="Photos on a map of Europe"></picture>

### Today, and adding things where they belong

Home brings your tasks, your journal and what you were working on onto one page. Quick add reads dates and times as you type. Today in Tasks puts your list next to the hours of the day.

| | |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.webp"><img src="docs/screenshots/home.webp" alt="Home: a greeting, search and create in one box, and recent work"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tasks-dark.webp"><img src="docs/screenshots/tasks.webp" alt="Tasks: Today, with a schedule"></picture> |
| **Home.** Search, create and pick up where you were. | **Tasks.** The day as a list and a schedule. |

### Office files, edited right in Drift

Word, Excel and PowerPoint files open and edit in Drift's built-in editor. No second server needed.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/office-dark.webp"><img src="docs/screenshots/office.webp" alt="An Excel workbook open in Drift"></picture>

### Pages, whiteboards and databases

A block editor with subpages, links and embeds, live merging across devices and full history. Whiteboards sit next to your pages and embed in them. Bases hold up to 100,000 rows in grid, board, calendar, timeline, form and chart views, with typed formulas and Excel import.

| | |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/page-dark.webp"><img src="docs/screenshots/page.webp" alt="A page with a table, a checklist and headings"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/base-dark.webp"><img src="docs/screenshots/base.webp" alt="A base with grouped records and totals"></picture> |
| **Pages.** Write, plan and link. | **Bases.** A budget with groups, totals and a dashboard. |

## Everything else

| | |
| --- | --- |
| **Drive** | List, grid and visual views, resumable uploads, versions and a trash with Undo. |
| **Search** | A command palette with previews, and full-text search across files, pages and tasks. |
| **Previews** | Photos, camera raw and HEIC, PDF, Office, video, audio, EPUB, archives and 3D models, with no extra tools. |
| **Sharing** | Links with a password, expiry and download limit, and file requests. |
| **Offline** | Installs as an app and works without a connection. |
| **WebDAV** | Open Drift in Finder, Explorer or rclone with an app password. |
| **With Compass** | Find photos by describing them, rewrite and translate text, and name files. [Compass](https://github.com/jessevl/compass) runs on your own server. |

## Install

### With Yard (recommended)

In [Yard](https://github.com/jessevl/yard), open Apps › Pre-built apps and install Drift. Yard sets up sign-in, storage, backups, your domain and updates.

### On its own, with Docker Compose

```yaml
services:
  drift:
    image: ghcr.io/jessevl/drift:latest
    restart: unless-stopped
    ports: ["8090:8090"]
    volumes: ["drift-data:/app/pb_data"]
volumes:
  drift-data:
```

The first start prints a one-time link in its log (`docker compose logs drift`). Open it to create the owner account. Put a reverse proxy with HTTPS in front for anything but local use: [deploy/README.md](deploy/README.md) explains the proxy, backups and recovery, and [docs/configuration.md](docs/configuration.md) lists every setting.

## Not supported

- **An iPhone app.** Add Drift to the home screen from the browser.
- **A synced desktop folder.** Use WebDAV.

More in [docs/limitations.md](docs/limitations.md).

## Documentation

- [Product](docs/product.md): what each part does
- [Guides](docs/README.md): WebDAV, Office files, backups and importing
- [Configuration](docs/configuration.md): every setting of the server
- [Architecture](docs/architecture.md): data model, sync and the frontend
- [API](docs/api/README.md): the endpoints

## Credits

Place names come from [GeoNames](https://www.geonames.org) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and borders from [Natural Earth](https://www.naturalearthdata.com). The photo editor's film looks are converted from [EmulsionPresets](https://github.com/peva3/EmulsionPresets) (MIT). Parts of Drift come from [Planneer](https://github.com/jessevl/planneer), its predecessor. Everything else is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Contributing

Go and [PocketBase](https://pocketbase.io) on the server, React and TypeScript on [Frameer](https://github.com/jessevl/frameer) in the browser. `make dev` starts both, and `make check` runs every check. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, or [AGENTS.md](AGENTS.md) if you work with a coding agent.

## License

[AGPL-3.0](LICENSE). Report security issues privately through GitHub's *Report a vulnerability* ([SECURITY.md](SECURITY.md)).
