/**
 * @file PeopleFacesSlot.tsx
 * @description Settings › Compass, People and faces (a group of Frameer's settings kit rows): what People does and that nothing leaves the server, the On switch (the workspace owner's alone; members see who can), "Needs Compass" while Compass does not find faces (it is set up at the top of the same page), the analysis status ("Analysing 3 of 14 photos", "Waiting until 01:00 (Only at night is on) · Analyse now", "Paused", "Done · 14 photos, 9 faces"), "Only analyse at night (01:00–06:00 server time)", Pause or Resume, and "Turn off and delete all face data…" behind a confirmation. Turning the switch off asks the same question. The card polls while photos are analysed, models download or a turn-off is deleting.
 * Used by: CompassSettings (after the server owner's groups, above "You").
 */
import { useCallback, useEffect, useState } from "react";
import { toastError, toastSuccess } from "@frameer/components";
import { Group, ROW_BUTTON, Row, SwitchRow } from "@frameer/settings";
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { analyseNow, savePeopleSettings, type PeopleSettings } from "@/api/facesApi";
import { useFacesStore } from "@/stores/facesStore";
import { peopleBusy, progressPercent, statusLine } from "@/stores/selectors/people";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const POLL_MS = 3000;

/** Without Compass nothing is analysed: one quiet row says so; Compass is set up at the top of this page, and People already found stays. */
function NeedsCompass() {
  return <Row line="sparkle" label="Needs Compass" hint="Faces are found by Compass. People found before stay." testId="people-needs-compass" />;
}

export function PeopleFacesSlot() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const settings = useFacesStore((s) => (s.workspace === workspace ? s.settings : null));
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    if (!workspace) return;
    await useFacesStore.getState().refresh(workspace);
  }, [workspace]);
  useEffect(() => {
    void reload();
  }, [reload]);

  const busy = peopleBusy(settings);
  useEffect(() => {
    if (!busy) return;
    // Only while the tab is in view: a hidden tab does not ask the server how far a download or a scan is.
    const timer = setInterval(() => { if (!document.hidden) void reload(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [busy, reload]);

  if (!workspace || !settings) return null;
  const canManage = settings.canManage;

  const save = async (patch: Partial<Pick<PeopleSettings, "enabled" | "nightOnly" | "paused">>, done?: string) => {
    setSaving(true);
    try {
      useFacesStore.getState().setSettings(workspace, await savePeopleSettings(workspace, patch));
      if (done) toastSuccess(done);
      void useFacesStore.getState().refresh(workspace);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };
  const turnOff = () =>
    useConfirmStore.getState().requestConfirm({
      title: "Turn off People?",
      message: "Every face, face embedding and person of this workspace is deleted. Names you gave are lost.",
      detail: "Your photos are not touched. Turning People on again analyses them from the start.",
      confirmLabel: "Turn off and delete",
      variant: "danger",
      onConfirm: () => void save({ enabled: false }, "People is off; face data is being deleted"),
    });
  const percent = progressPercent(settings.progress);
  const status = statusLine(settings);
  const runNow = async () => {
    setSaving(true);
    try {
      useFacesStore.getState().setSettings(workspace, await analyseNow(workspace));
      toastSuccess("Analysing now");
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not start");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Group
      title="People and faces"
      testId="people-settings"
      foot={
        <>
          <p>Finds faces on this server and groups them into people. Nothing leaves the server.</p>
          {!canManage ? <p>Only the workspace owner can change these settings.</p> : null}
        </>
      }
    >
      <SwitchRow
        line="people"
        label="Find people in photos"
        hint={canManage ? "For everyone in this workspace" : "The workspace owner turns this on"}
        on={settings.enabled}
        disabled={!canManage || saving || settings.purging}
        onChange={(on) => (on ? void save({ enabled: true }, "People is on") : turnOff())}
        testId="faces-on"
      />
      {settings.purging ? <Row line="loader" label={<span role="status">Deleting face data…</span>} /> : null}
      {!settings.compass && (settings.enabled || canManage) ? <NeedsCompass /> : null}
      {settings.enabled ? (
        <>
          <div className="px-3.5 py-2.5 max-sm:px-3">
            <div className="flex items-center justify-between gap-3 text-[13px] text-[var(--ink)]">
              <span role="status">{status.text}</span>
              <span className="flex flex-none items-center gap-3">
                <span className="tabular-nums text-[var(--ink-2)]">{`${percent}%`}</span>
                {status.canAnalyseNow && canManage ? (
                  <button type="button" className={ROW_BUTTON} disabled={saving} onClick={() => void runNow()}>
                    Analyse now
                  </button>
                ) : null}
              </span>
            </div>
            <div role="progressbar" aria-label="Face analysis" aria-valuemin={0} aria-valuemax={settings.progress.total} aria-valuenow={settings.progress.analysed} className="mt-2 h-1.5 rounded-full bg-[var(--paper-3)]">
              <span className="block h-full rounded-full bg-[var(--ink-2)]" style={{ width: `${percent}%` }} />
            </div>
          </div>
          {canManage ? (
            <>
              <SwitchRow line="moon" label="Only analyse at night" hint="01:00–06:00 server time" on={settings.nightOnly} disabled={saving} onChange={(on) => void save({ nightOnly: on })} />
              <Row
                line={settings.paused ? "play" : "pause"}
                label="Analysis"
                value={settings.paused ? "Paused" : "Running"}
                control={
                  <button type="button" className={ROW_BUTTON} disabled={saving} onClick={() => void save({ paused: !settings.paused }, settings.paused ? "Analysis resumed" : "Analysis paused")}>
                    {settings.paused ? "Resume" : "Pause"}
                  </button>
                }
              />
              <Row line="trash" label="Turn off and delete all face data…" danger onClick={turnOff} />
            </>
          ) : null}
        </>
      ) : null}
    </Group>
  );
}
