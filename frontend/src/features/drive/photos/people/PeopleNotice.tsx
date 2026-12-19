/**
 * @file PeopleNotice.tsx
 * @description The one-time notice members see in Photos after the workspace owner turned People on: what it does and that nothing leaves the server, with a link to People and a dismiss that the server remembers for the member.
 * Used by: PhotosView (above the Memories row).
 */
import { useEffect } from "react";
import { AppLink } from "@frameer/shell/AppLink";
import { dismissPeopleNotice } from "@/api/facesApi";
import { X } from "@/items/icons/lucide";
import { PEOPLE_HREF } from "@/lib/photosZoom";
import { useFacesStore } from "@/stores/facesStore";

export function PeopleNotice({ workspace }: { workspace: string | null }) {
  const settings = useFacesStore((s) => (s.workspace === workspace ? s.settings : null));
  useEffect(() => {
    if (workspace) useFacesStore.getState().ensure(workspace);
  }, [workspace]);
  if (!workspace || !settings?.enabled || !settings.notice) return null;

  const dismiss = () => {
    useFacesStore.getState().setSettings(workspace, { ...settings, notice: false });
    void dismissPeopleNotice(workspace).catch(() => undefined);
  };
  return (
    <div role="status" data-testid="people-notice" className="flex items-start gap-3 rounded-[var(--radius-list)] bg-[var(--paper-2)] px-3.5 py-3 text-[13px] text-[var(--ink)]">
      <p className="m-0 flex-1">
        People is on in this workspace: Drift finds faces in photos on this server and groups them into people. Nothing leaves the server. <AppLink href={PEOPLE_HREF}>See People</AppLink>
      </p>
      <button type="button" aria-label="Dismiss" onClick={dismiss} className="flex h-7 w-7 flex-none items-center justify-center rounded-full border-0 bg-transparent text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <X className="h-3.5 w-3.5" strokeWidth={2} />
      </button>
    </div>
  );
}
