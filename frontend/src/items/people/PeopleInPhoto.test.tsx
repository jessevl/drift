/**
 * @file PeopleInPhoto.test.tsx
 * @description Tests Quick Look's People section: the people in a photo with their box on hover, answering an uncertain match, naming an unnamed face, and "Tag someone" drawing a box and naming it; nothing while People is off.
 * Used by: Vitest.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const api = vi.hoisted(() => ({ fetchFaces: vi.fn(), answerFace: vi.fn(), tagFace: vi.fn(), deleteFace: vi.fn(), fetchPeopleSettings: vi.fn(), fetchPeopleList: vi.fn() }));
vi.mock("@/api/facesApi", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/facesApi")>()), ...api }));
vi.mock("@frameer/components", async (importOriginal) => ({ ...(await importOriginal<typeof import("@frameer/components")>()), toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock("@frameer/shell/AppLink", () => ({
  AppLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import type { Face, PeopleSettings } from "@/api/facesApi";
import { useFacesStore } from "@/stores/facesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { makeItem } from "@/test-utils/items";
import { PeopleInPhoto } from "./PeopleInPhoto";

const on: PeopleSettings = { enabled: true, nightOnly: false, paused: false, canManage: false, notice: false, compass: true, progress: { analysed: 1, total: 1 }, purging: false };
const face = (id: string, over: Partial<Face> = {}): Face => ({ id, item: "p1", box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, person: "", assignedBy: "", manual: false, thumb: "", ...over });
const photo = makeItem({ id: "p1", type: "file", name: "IMG_1.jpg", mime: "image/jpeg", thumbs: { m: "abc" }, meta: { width: 400, height: 300 } });

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  useWorkspaceStore.setState({ currentWorkspaceId: "ws1" });
  useFacesStore.setState({ workspace: "ws1", settings: on, namedCount: 1 });
  api.fetchFaces.mockResolvedValue([face("f1", { person: "ana", personName: "Ana", assignedBy: "auto" }), face("f2", { suggested: { id: "ben", name: "Ben", score: 0.4 } }), face("f3")]);
});
afterEach(cleanup);

describe("PeopleInPhoto", () => {
  it("lists the people, shows a box on hover and answers a match", async () => {
    api.answerFace.mockResolvedValue(face("f2"));
    render(<PeopleInPhoto item={photo} />);
    const ana = await screen.findByRole("link", { name: "Ana" });
    expect(ana).toHaveAttribute("href", "/drive/photos/people/ana");
    expect(screen.queryByTestId("face-box-focus")).toBeNull();
    const row = ana.closest("li");
    if (!row) throw new Error("no row");
    fireEvent.mouseEnter(row);
    expect(screen.getByTestId("face-box-focus")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(api.answerFace).toHaveBeenCalledWith("ws1", "f2", { person: "ben" }));
    expect(screen.getByRole("button", { name: "Who is this?" })).toBeInTheDocument();
  });

  it("tags someone with a box drawn by hand", async () => {
    api.tagFace.mockResolvedValue(face("f4", { manual: true }));
    render(<PeopleInPhoto item={photo} />);
    fireEvent.click(await screen.findByRole("button", { name: "Tag someone" }));
    const frame = screen.getByTestId("face-photo");
    frame.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(frame, { clientX: 40, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(frame, { clientX: 120, clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(frame, { clientX: 120, clientY: 120, pointerId: 1 });
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Cleo" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.tagFace).toHaveBeenCalledWith("ws1", { item: "p1", box: { x: 0.1, y: 0.1, w: 0.2, h: 0.3 }, name: "Cleo" }));
  });

  it("shows nothing while People is off", () => {
    useFacesStore.setState({ workspace: "ws1", settings: { ...on, enabled: false }, namedCount: null });
    const { container } = render(<PeopleInPhoto item={photo} />);
    expect(container).toBeEmptyDOMElement();
    expect(api.fetchFaces).not.toHaveBeenCalled();
  });
});
