/**
 * @file PhotoFoldersSection.tsx
 * @description Settings › Photos, Folders in Photos: a group of Frameer's settings kit with each folder Photos shows as a row (folder icon, its name, where it sits quietly under it, a Remove button), "Add folder" which opens the folder picker, and one line saying what it means. Nothing chosen shows the default Photos row, and removing the last chosen folder goes back to it. Only the workspace owner changes it; members see the list.
 * Used by: PhotosSettings (first card).
 */
import { useEffect, useState } from "react";
import { toastError, toastSuccess } from "@frameer/components";
import { Group, ROW_BUTTON, Row } from "@frameer/settings";
import { useDestinationPickerStore } from "@/stores/destinationPickerStore";
import { usePhotoFoldersStore, watchPhotoFolders } from "@/stores/photoFoldersStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function PhotoFoldersSection() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const state = usePhotoFoldersStore();
  const [saving, setSaving] = useState(false);
  useEffect(() => (workspace ? watchPhotoFolders(workspace) : undefined), [workspace]);
  if (!workspace || !state.loaded || state.workspace !== workspace) return null;

  // Adding to the default list keeps the Photos folder it showed: the setting then names every folder.
  const ids = state.folders.map((f) => f.id);
  const save = async (ids: string[]) => {
    setSaving(true);
    try {
      await usePhotoFoldersStore.getState().save(workspace, ids);
      toastSuccess("Photos folders saved");
    } catch (error) {
      toastError(error instanceof Error ? error.message : "That did not work");
    } finally {
      setSaving(false);
    }
  };
  const add = () =>
    useDestinationPickerStore.getState().requestChoose("Add a folder to Photos", (id) => {
      if (!ids.includes(id)) void save([...ids, id]);
    });

  return (
    <Group
      title="Folders in Photos"
      testId="photo-folders"
      action={
        state.canManage ? (
          <button type="button" className={ROW_BUTTON} disabled={saving} onClick={add}>
            Add folder
          </button>
        ) : undefined
      }
      foot={
        <>
          <p>Photos shows photos and videos in these folders and their subfolders.</p>
          {!state.canManage ? <p>Only the workspace owner can change this.</p> : null}
        </>
      }
    >
      {state.folders.length === 0 ? (
        <Row line="folder" label="No Photos folder yet" hint="There is no Photos folder yet. Add a folder, or upload in Photos and it is made for you." />
      ) : (
        state.folders.map((folder) => (
          <Row
            key={folder.id}
            line="folder"
            label={folder.name}
            hint={folder.path}
            control={
              state.canManage && !state.isDefault ? (
                <button type="button" className={ROW_BUTTON} aria-label={`Remove ${folder.name}`} disabled={saving} onClick={() => void save(ids.filter((id) => id !== folder.id))}>
                  Remove
                </button>
              ) : undefined
            }
          />
        ))
      )}
    </Group>
  );
}
