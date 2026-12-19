/**
 * @file usePeopleList.ts
 * @description Loads the People view's list (people, suggested groups, hidden ones on request, the review count and the analysis progress) and reloads it after a change; the pane's count is refreshed with it.
 * Used by: PeopleView.
 */
import { useCallback, useEffect, useState } from "react";
import { fetchPeopleList, type PeopleList } from "@/api/facesApi";
import { useFacesStore } from "@/stores/facesStore";

export interface PeopleListState {
  list: PeopleList | null;
  failed: boolean;
  reload: () => Promise<void>;
}

export function usePeopleList(workspace: string | null, withHidden: boolean): PeopleListState {
  const [list, setList] = useState<PeopleList | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(
    (): Promise<void> =>
      workspace
        ? fetchPeopleList(workspace, withHidden).then(
            (next) => {
              setList(next);
              setFailed(false);
            },
            () => setFailed(true),
          )
        : Promise.resolve(),
    [workspace, withHidden],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const reloadAll = useCallback(async () => {
    await reload();
    if (workspace) void useFacesStore.getState().refresh(workspace);
  }, [reload, workspace]);

  return { list, failed, reload: reloadAll };
}
