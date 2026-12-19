/**
 * @file albumMenu.tsx
 * @description The menu of one album, the same on a card of the Albums page, a "Recent albums" row and in the Photos pane: Open, Rename, Set cover, Share (the workspace's people only), Download and Delete (to the Trash, with Undo). An album is not a file, so the file actions (Move to, Tag, Compress, offline) are left out.
 * Used by: itemMenu (buildItemMenu).
 */
import { toastSuccess } from "@frameer/components";
import { LineIcon, type LineName } from "@frameer/icons/LineIcon";
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { downloadAlbum } from "@/api/downloadApi";
import type { ItemCommands } from "@/items/actions/useItemCommands";
import type { MenuEntry } from "@/items/ui/MenuList";
import type { Item } from "@/items/types";
import { albumName, isSmartAlbum } from "./albumFacts";

const icon = (name: LineName) => <LineIcon name={name} size={18} inherit />;

export function albumMenu(album: Item, commands: ItemCommands): MenuEntry[] {
  const manual = !isSmartAlbum(album);
  return [
    { id: "open", label: "Open", icon: icon("open"), onSelect: () => commands.open(album), hint: "↵" },
    { id: "rename", label: "Rename", icon: icon("rename"), onSelect: () => commands.rename(album) },
    ...(manual
      ? [
          {
            id: "set-cover",
            label: "Set cover",
            icon: icon("cover"),
            // The cover is one of the album's photos: the album opens and says how.
            onSelect: () => {
              commands.open(album);
              toastSuccess("Select a photo, then Use as cover");
            },
          },
        ]
      : []),
    { id: "share", label: "Share…", icon: icon("share"), onSelect: () => commands.share(album), divider: true },
    ...(manual
      ? [
          {
            id: "download",
            label: "Download",
            icon: icon("download"),
            onSelect: () =>
              useConfirmStore.getState().requestConfirm({
                title: `Download “${albumName(album)}”?`,
                message: "The photos arrive as one zip named after the album.",
                confirmLabel: "Download",
                onConfirm: () => downloadAlbum(album.id),
              }),
          },
        ]
      : []),
    { id: "delete", label: "Delete", icon: icon("trash"), onSelect: () => commands.trash([album]), danger: true, divider: true },
  ];
}
