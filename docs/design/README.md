# Design reference

The rules the interface follows: a warm ivory canvas, large rounded paper cards, one coral accent and quiet metadata.

Tokens live in Frameer's `src/styles/tokens.css`, the single place for colors, radii, shadows and type. Components use CSS variables only: no new hex colors, shadows or radii in components. Tokens of one section sit in `frontend/src/styles/`.

## Tokens

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--canvas` | `#F5F4F1` | `#0F0E0E` | App background |
| `--paper` | `#FFFFFF` | `#171515` | Cards: sidebar, stage, side panel |
| `--paper-2` | `#FAF9F7` | `#1D1A1A` | Table headers, previews, panels set on paper |
| `--paper-3` | `#F1EFEB` | `#252221` | Segmented control track |
| `--ink` | `#1C1B1A` | `#F2EEE9` | Primary text |
| `--ink-2` | `#6F6A64` | `#ADA69E` | Secondary text and metadata (4.5:1 or better) |
| `--ink-3` | `#9C968E` | `#7A746D` | Icons and placeholders only, never text |
| `--line` / `--line-2` | `#ECE8E2` / `#E0DBD3` | `#272423` / `#34302F` | Hairlines and card borders / control borders |
| `--hover` / `--active` | `#F6F4F0` / `#EEECE6` | `#1F1C1C` / `#2C2828` | Row hover / active tool |
| `--coral` | `#E8705F` | `#EC7663` | Icon-only create button, active icons, meters, checkboxes |
| `--coral-strong` | `#C24F3B` | `#D9604C` | Coral buttons with text (white text at 4.5:1) |
| `--coral-ink` | `#B84733` | `#F39A8A` | Coral text and links |
| `--coral-soft` | `rgba(232,112,95,.08)` | `rgba(236,118,99,.13)` | Selection background, current nav item |
| `--coral-line` | `#F2B6AC` | `rgba(236,118,99,.42)` | Current nav item ring, selected tile ring |
| `--focus-ring` | `#CF5C49` | `#EC7663` | Keyboard focus rings and focused field borders: 3:1 or more on paper, canvas, paper-2, paper-3, hover and active (light 3.62:1 on the canvas, dark 5.52:1 on paper-3) |
| `--bar` | paper at 93% | paper at 93% | The floating material's fill, with Frameer's `--float-blur` (32 px, saturated 1.8); `--bar-height` is 56 px |

- **Shadows:** `--shadow-card` (the cards), `--shadow-pill` (pills, the active rail item and segment), `--shadow-float` (floating bars, menus, the phone tab bar), `--shadow-fab` (the coral create button), each with a dark variant.
- **Radii:** cards 24, list containers and tiles 18, segmented track 16, thumbnails 13, tab pills, hints and segments 12, tree items 10, glyphs 9, pills fully round.
- **Type:** Geist and Geist Mono (`@fontsource-variable/geist*`).

| Use | Size / weight |
| --- | --- |
| View title (folder, Home, smart folder) | 28 to 30 / 700, tracking -0.025em; a page's own title is 40 / 700 |
| Section heading | 21 / 650 |
| Document body | 15.5 / 400, 26 px line height |
| UI text | 14 / 500 |
| Metadata | 12.5 / 400 |
| Section kicker | 11 / 600, uppercase, +0.08em |

## Color

- **Coral marks actions, the current item and selection, and nothing else.** Coral buttons with text use `--coral-strong`, coral text uses `--coral-ink`, and the bare `--coral` is for controls without text. One coral button per view or dialog.
- **Ten named hues** color everything people color (Frameer's `styles/hues.css`): Gray, Brown, Orange, Yellow, Green, Teal, Blue, Purple, Pink, Red. Each has `--hue-<name>-fill`, `-stroke`, `-ink` (text on the fill) and `-mark` (highlighter). Coral is never a hue. Stored colors are hue names; other values are read as the nearest hue (`toHue`).
- **Charts** use `--chart-1..10`, the stroke step of each hue in a fixed order. Color is never the only cue.
- **Contrast** of text is at least 4.5:1 in both themes. Focus rings use `--focus-ring`, which has 3:1 against every surface, never `--coral-line`.
- A rounded item has no colored edge on one side; its color goes in the fill.

## Motion

Frameer's `motion.css` holds the durations: `--dur-instant` 80 ms (hover, press), `--dur-quick` 120 ms (row actions, tooltips), `--dur-base` 200 ms (menus), `--dur-gentle` 320 ms (panels, sheets, Quick Look) and `--dur-drift` 600 ms (ambient, never blocks input). There is one spring, `--spring`. A button opts into an icon's gesture with `data-motion`. Only sync and upload loop. With `prefers-reduced-motion: reduce` animations are off.

## Item glyphs

Items are drawn as colored glass (`frontend/src/items/icons/`); `ItemGlyph` picks the drawing and the color, so an item looks the same everywhere.

- **Shapes.** Folders keep the folder shape. Drift's own types are rounded cards without a fold. Uploaded files have a folded corner. At 32 px and below a simpler drawing is used.
- **Colors.** One base hue per kind (`--glyph-fg`); every other tone is derived from it. An item's own color replaces it. Only types marked `styleable` in the registry take a color or a custom icon.
- **Folder pocket.** It opens while the folder is hovered, focused or a drop target.

| Kind | Color | Kind | Color |
| --- | --- | --- | --- |
| Folder | `#D17A00` | Slides | `#E0601A` |
| Page (and page folder) | `#64748B` (slate) | Text | `#4C7F8A` |
| Smart folder | `#6B655E` | Image | `#0F8F96` |
| Base | `#0F766E` | Video | `#B3379E` |
| Album | `#C2477A` | Audio | `#D63B7C` |
| Task list | `#13955A` | Archive | `#9A6A2A` |
| Whiteboard | `#7C4DE0` | Code | `#2B7BD0` |
| PDF | `#DC3B2B` | E-book | `#A3562E` |
| Document | `#5246D9` | Disk image | `#6F63D6` |
| Sheet | `#1E9E48` | Executable / Shortcut | `#2F7FA5` / `#0E8FB0` |
| Other | `#78716C` | | |

## Pictures

Pictures are calm isometric clay scenes in greys with small coral and hue accents, under one light that follows the hour. The kit is Frameer's `src/clay`, the scenes are in `src/items/pictures` and load lazily. They appear where the app pauses (empty states, Home's desk, Focus, templates, loading), never in lists or bars. A picture is decoration (`aria-hidden`); what it shows is always said in text too. It runs only while on screen and something moves. Screenshot tests mask `[data-clay]`.

## Line icons

Everything you click uses Drift line, Frameer's own outline set drawn in `currentColor`. Import icons from `@/items/icons/lucide`; ESLint forbids `lucide-react` in the app. Lucide appears only as the custom icon a person picks for an item.

- Grey at rest, `--ink` on hover, `--coral-ink` for the current section.
- Each drawing names its moving part, and it moves on hover and focus of the control around it. Nothing loops by itself.
- A drawing exists once. A generic one belongs in Frameer's set. Use one drawing for one action: no two actions in a menu share an icon.
- Icons in settings and property rows are neutral, without colored tiles.

## Material

Everything that floats (docked bar, pills, menus, toasts, sheets, the phone's bars) uses one translucent, blurred material: `--bar` with Frameer's `--float-blur`, and `--bar-sheet` where it carries text over the page. Content scrolls under floating chrome and rests clear of it at both ends. A view with its own scroll container uses `stageScroll` and `STAGE_SCROLL` (`src/lib/stageScroll.ts`).

## Layout

- **Desktop frame.** The rail (62 px) stands on the canvas. One card beside it holds the pane (230 px), the stage and the side panel (340 px).
- **Docked bar.** 56 px, over the stage and the panel. Left the breadcrumb, then the view's tools, search and the panel toggle. Views register tools with `useStageTools`.
- **One display switch per view**, in the bar, with only the modes that view has. Sort, group and filter pills say what is set.
- **Pane.** The heading with a "+", then rows of 32 px under uppercase kickers. The current row is `--coral-soft` with a `--coral-line` ring.
- **Lists** are one container with hairlines between rows, never a card per row. Columns of low priority hide on narrow stages.
- **Tiles** have a 4:3 thumbnail, the name and one line of metadata.
- **Metadata** is one quiet line. Native extensions show only in Drive's file views, dimmed.
- **Extras at rest are hidden.** Row actions appear on hover and focus; on touch they are always reachable.
- **Saving is automatic.** Panels have no Save button. The state is a quiet "Saved", and an item the server refused is named with Retry and Discard.
- **Empty states** use `EmptyState`: a picture, a short title, one sentence and at most one action.

### Hints

The status line is one quiet line at the bottom left of the stage ("12 items · 1.9 GB"), in its own 32 px strip so it never covers content. Each view publishes its own text (`app/shell/statusText.ts`, `useStageText`).

## Components

- **Context menus** have one layout for every item: up to four quick icon actions, grouped entries with their shortcuts, a color row for types that take one, "More" for the rest, and the destructive entry last in `--coral-ink`. A menu on several items shows only what applies to all of them. It opens on right-click, long press and the "..." button.
- **Title buttons.** On an open item the icon opens the icon picker and the name becomes a field. F2 renames. Enter saves, Escape cancels.
- **Selection pill.** At the bottom center of the stage, with the count, the actions and Delete last. It is the same in every view.
- **Selects** use Frameer's `Select`; ESLint rejects a native `<select>`.
- **Drag and drop** uses one drag layer (`items/dnd/dragLayer.ts`): a lifted card with the count, faded sources, and a coral ring on the target.
- **Toasts** say what happened and offer Undo where the action can be undone.
- **Avatars** are initials on a color chosen from the user id (`avatarTone`), or a person glyph when the name is not known.

## Panels

- One scroll, no tabs. The title is in the docked bar. A sub-page replaces the content and has a back chevron.
- The subject first (glyph, name, one line of facts), then the preview and the actions, with at most one coral button. Destructive actions come last.
- Sections stand under uppercase kickers in a fixed order. Property rows have a neutral icon, a label and a value.
- A row or section without a value is left out; there is no "None".
- Quick Look and the photo editor draw the same components on the dark token set.

## Photo editor controls

Each value has the control that suits it (`items/edit/photo/tactile/`).

| Control | Used for |
| --- | --- |
| Scrub dial: a ruler under a fixed needle | Exposure, straighten, temperature, tint |
| Slider on a track that previews the effect | Tone, vibrance, saturation, mixer |
| Plain slider | Amounts |
| Color wheel | Color grading |
| Curve with steppers | Tone curve |
| Chips with a drawing | Crop shapes, color bands |
| Segmented control | Two to four exclusive choices |

Every value can be typed, double-click resets it, Shift or Alt makes a drag ten times finer, and one drag is one undo step. On a phone one control shows at a time. Colors in tracks and wheels show the color the photo will take, so they are computed in OkLCh and are not tokens.

## Whiteboards

Drift draws every control of a whiteboard; Excalidraw's own interface is hidden.

- The controls sit at the edges so the canvas stays clear: the tool dock at the left (select, hand, shapes, arrows and lines, draw, text, sticky note, image, eraser), undo and redo at the bottom left, the minimap and zoom at the bottom right, and "Export and more" in the docked bar.
- The style bar appears only while something is selected, above the selection or below it, never over the dock.
- Each bar is `role="toolbar"` with one tab stop and arrow keys. Every button has an `aria-label` and a tooltip with its key.
- On a phone the tools are a bottom dock and the style opens as a sheet.
- An embedded board is view-only until Edit; Escape leaves editing.

## Phone

Below 768 px, by width on any device: a docked header, a bottom tab bar around the coral create button, the pane in a drawer, the side panel and menus as sheets, and the view's tools in a More menu. Touch targets are at least 44 px. No action depends on a gesture alone. `usePressedFeedback` answers a touch in the next frame, and `useFieldIntoView` keeps a focused field clear of the chrome and the keyboard.

The header always carries the title; nothing repeats it larger below. At the top of the Drive (Home, Files, Photos) the title is the switch between Files and Photos, with a coral marker under the one you are in. A folder, a list or an album has a back button and its own name. The sync dot shows only when something is not saved.

Files and Photos share one skeleton, so nothing moves when you switch: the header, one 44 px line, then the content on plain paper. The line says how much there is (in Photos, the day in view once you scroll, which opens a jump to a month) and ends in one View button, which names the sort or grouping, or in coral the filter that is on. Its sheet holds the layout or grouping, the sort or photo size (not for the cards of Months and Years, which go two by two), and what to show. Photos run from edge to edge and every row fills the width. The tree and the places of Photos are in More. A folder's description shows under the line when there is one; Details adds it.

## Accessibility

Use real `<button>` and `<a href>` elements, labelled inputs and an `aria-label` on every icon-only button. Everything is reachable by keyboard; trees and toolbars are one tab stop with arrow keys. Charts offer "View as table". The visual specs run axe in light and dark.

## Brand

The name is Drift, set in Geist 650 with -0.045em tracking. The mark is the app icon in `frontend/public/icons/`: `app-icon.svg` where a tile reads best, `app-icon-no-backdrop.svg` on a light surface, `app-icon-outline.svg` in one color. `npm run icons` renders the files.
