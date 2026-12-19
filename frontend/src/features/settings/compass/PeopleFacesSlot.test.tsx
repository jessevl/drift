/**
 * @file PeopleFacesSlot.test.tsx
 * @description Tests the People and faces card: the owner's switch and controls, a member's read-only view, the "Needs Compass" row without Compass, progress, Pause, and the confirmation before a turn-off deletes everything.
 * Used by: Vitest.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  fetchPeopleSettings: vi.fn(),
  savePeopleSettings: vi.fn(),
  fetchPeopleList: vi.fn(),
  analyseNow: vi.fn(),
}));
vi.mock("@/api/facesApi", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/facesApi")>()), ...api }));
vi.mock("@frameer/components", async (importOriginal) => ({ ...(await importOriginal<typeof import("@frameer/components")>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

import type { PeopleSettings } from "@/api/facesApi";
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { useFacesStore } from "@/stores/facesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { peopleBusy, statusLine } from "@/stores/selectors/people";
import { PeopleFacesSlot } from "./PeopleFacesSlot";

const settings = (over: Partial<PeopleSettings> = {}): PeopleSettings => ({
  enabled: true,
  nightOnly: true,
  paused: false,
  canManage: true,
  notice: false,
  compass: true,
  progress: { analysed: 41880, total: 48000 },
  purging: false,
  ...over,
});
beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  useWorkspaceStore.setState({ currentWorkspaceId: "ws1" });
  useFacesStore.setState({ workspace: null, settings: null, namedCount: null });
  api.fetchPeopleList.mockResolvedValue({ people: [], suggested: [], hiddenCount: 0, reviewCount: 0, progress: { analysed: 0, total: 0 } });
});
afterEach(cleanup);

describe("PeopleFacesSlot", () => {
  it("shows the owner the switch, the progress and the controls", async () => {
    api.fetchPeopleSettings.mockResolvedValue(settings());
    render(<PeopleFacesSlot />);
    expect(await screen.findByRole("heading", { name: "People and faces" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Find people in photos" })).toBeChecked();
    expect(screen.queryByTestId("people-needs-compass")).toBeNull();
    expect(screen.getByText("Analysed 41,880 of 48,000 photos")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Face analysis" })).toHaveAttribute("aria-valuenow", "41880");
    expect(screen.getByRole("switch", { name: /Only analyse at night/ })).toBeChecked();

    api.savePeopleSettings.mockResolvedValue(settings({ paused: true }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(api.savePeopleSettings).toHaveBeenCalledWith("ws1", { paused: true }));
  });

  it("asks before turning off, and only deletes once confirmed", async () => {
    api.fetchPeopleSettings.mockResolvedValue(settings());
    api.savePeopleSettings.mockResolvedValue(settings({ enabled: false, purging: true }));
    render(<PeopleFacesSlot />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off and delete all face data…" }));
    expect(useConfirmStore.getState().isOpen).toBe(true);
    expect(api.savePeopleSettings).not.toHaveBeenCalled();
    useConfirmStore.getState().confirm();
    await waitFor(() => expect(api.savePeopleSettings).toHaveBeenCalledWith("ws1", { enabled: false }));
  });

  it("lets a member see the state but not change it", async () => {
    api.fetchPeopleSettings.mockResolvedValue(settings({ canManage: false }));
    render(<PeopleFacesSlot />);
    expect(await screen.findByRole("switch", { name: "Find people in photos" })).toBeDisabled();
    expect(screen.getByText("Only the workspace owner can change these settings.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  });

  it("says People needs Compass when Compass does not find faces, and keeps the controls", async () => {
    api.fetchPeopleSettings.mockResolvedValue(settings({ compass: false, status: { state: "no-compass", analysed: 3, total: 14, faces: 4 } }));
    render(<PeopleFacesSlot />);
    expect(await screen.findByTestId("people-needs-compass")).toHaveTextContent("Needs Compass");
    expect(screen.queryByRole("link", { name: "Set up Compass" })).toBeNull();
    expect(screen.getByText("Waiting for Compass")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Analyse now" })).toBeNull();
    expect(peopleBusy(settings({ compass: false }))).toBe(false);
  });

  it("says honestly what the analysis is doing and offers Analyse now while it waits for the night", async () => {
    const waiting = settings({ progress: { analysed: 1, total: 14 }, status: { state: "waiting", analysed: 1, total: 14, faces: 2, until: new Date(2026, 10, 12, 1, 0).toISOString() } });
    api.fetchPeopleSettings.mockResolvedValue(waiting);
    api.analyseNow.mockResolvedValue(settings({ status: { state: "analysing", analysed: 2, total: 14, faces: 3 } }));
    render(<PeopleFacesSlot />);
    expect(await screen.findByText(/Waiting until 01:00 \(Only at night is on\)/)).toBeInTheDocument();
    expect(peopleBusy(waiting)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Analyse now" }));
    await waitFor(() => expect(api.analyseNow).toHaveBeenCalledWith("ws1"));
    expect(await screen.findByText("Analysing 3 of 14 photos")).toBeInTheDocument();
  });

  it("shows Done with the face count and Paused", () => {
    expect(statusLine(settings({ status: { state: "done", analysed: 14, total: 14, faces: 9 } })).text).toBe("Done · 14 photos, 9 faces");
    expect(statusLine(settings({ paused: true })).text).toBe("Paused");
  });

  it("watches while something runs", () => {
    expect(peopleBusy(settings())).toBe(true);
    expect(peopleBusy(settings({ paused: true }))).toBe(false);
    expect(peopleBusy(settings({ enabled: false, purging: true }))).toBe(true);
    expect(peopleBusy(settings({ progress: { analysed: 5, total: 5 } }))).toBe(false);
    expect(peopleBusy(null)).toBe(false);
  });
});
