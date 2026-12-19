/**
 * @file liveDelete.ts
 * @description Deleting a live photo from Photos asks "Also delete the video part?" (yes by default), because the video is a file of its own that the timeline hides. The choice is a checkbox in the confirmation; Cancel keeps everything. Drive is unchanged: deleting the still there leaves the video, since everything is a file.
 * Downloading one offers "Photo" or "Photo and video" in the same way.
 * Used by: usePhotosSelection.
 */
import { createElement } from "react";
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { fetchMediaGroup } from "@/api/mediaGroupApi";
import type { Item } from "@/items/types";
import { DownloadChoice, VideoPartChoice } from "./LiveChoices";
import { isAppleLive } from "@/items/live/liveFacts";

/** The video files that belong to the live photos in the list. A failed lookup leaves the video where it is. */
async function videoPartsOf(stills: readonly Item[]): Promise<Item[]> {
  const found = await Promise.all(
    stills.map((still) =>
      fetchMediaGroup(still.id)
        .then((group) =>
          group.members.filter((m) => m.mime.startsWith("video/")),
        )
        .catch(() => []),
    ),
  );
  return found.flat();
}

/**
 * Resolves with what to delete: the list, plus the video parts of its live photos when the person says so. It never
 * resolves when they cancel. A list without live photos resolves at once.
 */
export function chooseLiveParts(list: readonly Item[]): Promise<Item[]> {
  const stills = list.filter(isAppleLive);
  if (stills.length === 0) return Promise.resolve([...list]);
  return new Promise((resolve) => {
    let also = true;
    const many = stills.length > 1;
    useConfirmStore.getState().requestConfirm({
      title: many
        ? `Delete ${stills.length} live photos?`
        : "Delete this live photo?",
      message: many
        ? "These photos have a video part each."
        : "This photo has a video part.",
      children: createElement(VideoPartChoice, {
        onChange: (value: boolean) => (also = value),
      }),
      confirmLabel: "Delete",
      variant: "danger",
      onConfirm: () => {
        if (!also) return resolve([...list]);
        void videoPartsOf(stills).then((videos) =>
          resolve([
            ...list,
            ...videos.filter((v) => !list.some((item) => item.id === v.id)),
          ]),
        );
      },
    });
  });
}

/** Resolves with what to download: the list, plus the video parts of its live photos when "Photo and video" is chosen. Never resolves on cancel. */
export function chooseLiveDownload(list: readonly Item[]): Promise<Item[]> {
  const stills = list.filter(isAppleLive);
  if (stills.length === 0) return Promise.resolve([...list]);
  return new Promise((resolve) => {
    let both = true;
    useConfirmStore.getState().requestConfirm({
      title: stills.length > 1 ? "Download live photos" : "Download live photo",
      message: "A live photo is a photo and a short video.",
      children: createElement(DownloadChoice, {
        onChange: (value: boolean) => (both = value),
      }),
      confirmLabel: "Download",
      onConfirm: () => {
        if (!both) return resolve([...list]);
        void videoPartsOf(stills).then((videos) =>
          resolve([
            ...list,
            ...videos.filter((v) => !list.some((item) => item.id === v.id)),
          ]),
        );
      },
    });
  });
}
