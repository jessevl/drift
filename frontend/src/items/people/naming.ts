/**
 * @file naming.ts
 * @description Naming a person when the name may already be taken: the rename is tried, and when the server answers that another person has the name, the user is asked to merge the two instead (the named person keeps the faces).
 * Used by: the People view (Name), the person page (Rename).
 */
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { mergePeople, nameConflict, updatePerson } from "@/api/facesApi";

/** Names the person, or after a confirmation merges them into the person who has the name. Resolves with the id that holds the name. */
export async function nameOrMerge(workspace: string, id: string, name: string): Promise<string> {
  try {
    await updatePerson(workspace, id, { name });
    return id;
  } catch (error) {
    const conflict = nameConflict(error);
    if (!conflict) throw error;
    const merged = await new Promise<boolean>((resolve) => {
      useConfirmStore.getState().requestConfirm({
        title: `Someone is already called ${name}`,
        message: `Merge these faces into ${name}?`,
        detail: "Every face moves to the person who has the name.",
        confirmLabel: "Merge",
        onConfirm: () => resolve(true),
      });
      // A cancelled dialog never calls back: the promise is settled by the store closing.
      const stop = useConfirmStore.subscribe((s) => {
        if (!s.isOpen) {
          stop();
          resolve(false);
        }
      });
    });
    if (!merged) throw new Error(`Someone is already called ${name}.`, { cause: error });
    await mergePeople(workspace, conflict, [id]);
    return conflict;
  }
}
