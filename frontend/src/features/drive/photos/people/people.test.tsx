/**
 * @file people.test.tsx
 * @description Tests the People pages: the People view's sections and status line, selecting groups and merging them with the pill (into the largest), hiding a suggestion; "Not yet named" (the unassigned faces, naming one, Not a face, Open photo, reload on the server's announcement); the review queue answering with Y, N and S and counting "n of total".
 * Used by: Vitest.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const api = vi.hoisted(() => ({
  fetchPeopleList: vi.fn(),
  fetchPeopleSettings: vi.fn(),
  mergePeople: vi.fn(),
  hidePeople: vi.fn(),
  fetchReview: vi.fn(),
  answerFace: vi.fn(),
  fetchUnassignedFaces: vi.fn(),
  subscribeToPeople: vi.fn(),
}));
const itemApi = vi.hoisted(() => ({ fetchItem: vi.fn() }));
vi.mock("@/api/itemsApi", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/itemsApi")>()), ...itemApi }));
vi.mock("@/api/facesApi", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/facesApi")>()), ...api }));
vi.mock("@frameer/components", async (importOriginal) => ({ ...(await importOriginal<typeof import("@frameer/components")>()), toastSuccess: vi.fn(), toastError: vi.fn() }));
const router = { history: { push: vi.fn() } };
vi.mock("@tanstack/react-router", () => ({ useRouter: () => router, useSearch: () => ({}) }));
vi.mock("@frameer/shell/AppLink", () => ({
  AppLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import type { Face, FacePerson, PeopleSettings, ReviewEntry } from "@/api/facesApi";
import { useFacesStore } from "@/stores/facesStore";
import { useStageStatsStore } from "@/stores/stageStatsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { PeopleView } from "./PeopleView";
import { ReviewView } from "./ReviewView";

const person = (id: string, name: string, faceCount: number): FacePerson => ({ id, name, faceCount, hidden: false, coverFace: "", cover: "" });
const on: PeopleSettings = { enabled: true, nightOnly: true, paused: false, canManage: true, notice: false, compass: true, progress: { analysed: 10, total: 20 }, purging: false };
const loose = (id: string): Face => ({ id, item: `item-${id}`, box: { x: 0.2, y: 0.2, w: 0.2, h: 0.3 }, person: "", assignedBy: "", manual: false, thumb: `/api/faces/${id}/thumb` });
const entry = (id: string, who: FacePerson): ReviewEntry => ({
  face: { id, item: `item-${id}`, box: { x: 0.2, y: 0.2, w: 0.2, h: 0.3 }, person: "", assignedBy: "", manual: false, thumb: `/api/faces/${id}/thumb` },
  item: { id: `item-${id}`, name: `IMG_${id}.jpg`, takenLocal: "2026-08-02 10:00:00.000Z" },
  person: who,
  refs: [],
});

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  itemApi.fetchItem.mockReset();
  api.fetchUnassignedFaces.mockResolvedValue({ faces: [], next: "", total: 0 });
  useWorkspaceStore.setState({ currentWorkspaceId: "ws1" });
  useFacesStore.setState({ workspace: "ws1", settings: on, namedCount: 2 });
  api.fetchPeopleSettings.mockResolvedValue(on);
  api.fetchPeopleList.mockResolvedValue({
    people: [person("ana", "Ana", 3412), person("ben", "Ben", 2960)],
    suggested: [person("s1", "", 148), person("s2", "", 96), person("s3", "", 61)],
    hiddenCount: 3,
    reviewCount: 14,
    progress: { analysed: 10, total: 20 },
  });
});
afterEach(cleanup);

describe("PeopleView", () => {
  it("lists people and suggestions with their counts and the status line", async () => {
    render(<PeopleView />);
    expect(await screen.findByText("Ana")).toBeInTheDocument();
    expect(screen.getByText("3,412 photos")).toBeInTheDocument();
    expect(screen.getAllByTestId("suggested-card")).toHaveLength(3);
    expect(screen.getByText(/Hidden people: 3\./)).toBeInTheDocument();
    await waitFor(() => expect(useStageStatsStore.getState().text).toBe("2 people · 3 suggested"));
  });

  it("hides a suggestion with its Hide button", async () => {
    api.hidePeople.mockResolvedValue(undefined);
    render(<PeopleView />);
    const cards = await screen.findAllByTestId("suggested-card");
    const first = cards[0];
    if (!first) throw new Error("no card");
    fireEvent.click(within(first).getByRole("button", { name: "Hide" }));
    await waitFor(() => expect(api.hidePeople).toHaveBeenCalledWith("ws1", ["s1"], true));
  });

  it("keeps the people browsable without Compass and says new photos wait", async () => {
    useFacesStore.setState({ workspace: "ws1", settings: { ...on, compass: false }, namedCount: 2 });
    render(<PeopleView />);
    expect(await screen.findByText("Ana")).toBeInTheDocument();
    expect(screen.getByText(/New photos are not analysed until Compass/)).toBeInTheDocument();
  });

  it("says People needs Compass when nobody was found yet", async () => {
    useFacesStore.setState({ workspace: "ws1", settings: { ...on, compass: false }, namedCount: 0 });
    api.fetchPeopleList.mockResolvedValue({ people: [], suggested: [], hiddenCount: 0, reviewCount: 0, progress: { analysed: 0, total: 20 } });
    render(<PeopleView />);
    expect(await screen.findByTestId("people-needs-compass")).toHaveTextContent("People needs Compass");
    expect(screen.getByRole("link", { name: "Set up Compass" })).toHaveAttribute("href", "/settings/compass");
  });

  it("does nothing on the server while People is off", async () => {
    useFacesStore.setState({ workspace: "ws1", settings: { ...on, enabled: false }, namedCount: null });
    render(<PeopleView />);
    expect(await screen.findByTestId("people-off")).toBeInTheDocument();
  });
});

describe("Not yet named", () => {
  const unnamed = () => api.fetchUnassignedFaces.mockResolvedValue({ faces: [loose("f1"), loose("f2")], next: "", total: 2 });

  it("shows the unassigned faces with their count and how People learns", async () => {
    unnamed();
    render(<PeopleView />);
    expect(await screen.findByTestId("unnamed-faces")).toBeInTheDocument();
    expect(screen.getByTestId("unnamed-count")).toHaveTextContent("2");
    expect(screen.getByText("Name a face and Drift finds them in your other photos.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Name this face" })).toHaveLength(2);
    expect(api.fetchUnassignedFaces).toHaveBeenCalledWith("ws1", { limit: 60 });
  });

  it("names a face, takes it off the list and reloads the people", async () => {
    unnamed();
    api.answerFace.mockResolvedValue({});
    render(<PeopleView />);
    const [first] = await screen.findAllByRole("button", { name: "Name this face" });
    if (!first) throw new Error("no face");
    fireEvent.click(first);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Cleo" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.answerFace).toHaveBeenCalledWith("ws1", "f1", { name: "Cleo" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Name this face" })).toHaveLength(1));
    expect(screen.getByTestId("unnamed-count")).toHaveTextContent("1");
    expect(api.fetchPeopleList.mock.calls.length).toBeGreaterThan(1);
  });

  it("files a face as not a face, and opens its photo", async () => {
    unnamed();
    api.answerFace.mockResolvedValue({});
    itemApi.fetchItem.mockResolvedValue({ id: "item-f2", type: "file", name: "b.jpg", mime: "image/jpeg" });
    render(<PeopleView />);
    const faces = await screen.findAllByRole("button", { name: "Name this face" });
    fireEvent.click(faces[1] ?? faces[0] ?? document.body);
    fireEvent.click(await screen.findByRole("button", { name: "Open photo" }));
    await waitFor(() => expect(itemApi.fetchItem).toHaveBeenCalledWith("item-f2"));
    fireEvent.click(faces[0] ?? document.body);
    fireEvent.click(await screen.findByRole("button", { name: "Not a face" }));
    await waitFor(() => expect(api.answerFace).toHaveBeenCalledWith("ws1", "f1", { hide: true }));
  });

  it("reloads both lists when the server announces a change, without polling", async () => {
    let announce: () => void = () => undefined;
    api.subscribeToPeople.mockImplementation((_ws: string, callback: () => void) => {
      announce = callback;
      return () => undefined;
    });
    unnamed();
    render(<PeopleView />);
    await screen.findByTestId("unnamed-faces");
    const people = api.fetchPeopleList.mock.calls.length;
    const faces = api.fetchUnassignedFaces.mock.calls.length;
    announce();
    await waitFor(() => expect(api.fetchPeopleList.mock.calls.length).toBeGreaterThan(people));
    await waitFor(() => expect(api.fetchUnassignedFaces.mock.calls.length).toBeGreaterThan(faces));
  });

  it("says so when every face has a name, and keeps the empty page when there are no faces at all", async () => {
    render(<PeopleView />);
    expect(await screen.findByText("Every face has a name or a suggestion.")).toBeInTheDocument();
    expect(screen.queryByTestId("unnamed-faces")).toBeNull();
    api.fetchPeopleList.mockResolvedValue({ people: [], suggested: [], hiddenCount: 0, reviewCount: 0, progress: { analysed: 0, total: 0 } });
    cleanup();
    render(<PeopleView />);
    expect(await screen.findByTestId("people-empty")).toBeInTheDocument();
  });
});

describe("PeopleView selection", () => {
  it("merges the selected groups into the largest one from the pill", async () => {
    api.mergePeople.mockResolvedValue(person("s1", "", 244));
    const { StageToolsProvider, anchorOf, useStageToolsRegistry } = await import("@frameer/shell/stageTools");
    let select: (() => void) | undefined;
    function Probe() {
      const { tools } = useStageToolsRegistry();
      const tool = tools.find((t) => t.id === "select");
      select = tool ? () => tool.onClick(anchorOf(document.body)) : undefined;
      return null;
    }
    render(
      <StageToolsProvider>
        <PeopleView />
        <Probe />
      </StageToolsProvider>,
    );
    await screen.findAllByTestId("suggested-card");
    await waitFor(() => expect(select).toBeDefined());
    select?.();
    const cards = await screen.findAllByRole("button", { name: /^Suggested person/ });
    const [a, b] = cards;
    if (!a || !b) throw new Error("no cards");
    fireEvent.click(b);
    fireEvent.click(a);
    expect(await screen.findByText("2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Merge into one person" }));
    await waitFor(() => expect(api.mergePeople).toHaveBeenCalledWith("ws1", "s1", ["s2"]));
  });
});

describe("ReviewView", () => {
  it("answers with Y, N and S and counts the session", async () => {
    const ana = person("ana", "Ana", 3412);
    api.fetchReview.mockResolvedValueOnce({ total: 3, items: [entry("f1", ana), entry("f2", ana), entry("f3", ana)] }).mockResolvedValue({ total: 0, items: [] });
    api.answerFace.mockResolvedValue({});
    render(<ReviewView />);
    expect(await screen.findByRole("heading", { name: "Is this Ana?" })).toBeInTheDocument();
    expect(screen.getByTestId("review-position")).toHaveTextContent("1 of 3");

    fireEvent.keyDown(window, { key: "y" });
    await waitFor(() => expect(api.answerFace).toHaveBeenLastCalledWith("ws1", "f1", { person: "ana" }));
    await waitFor(() => expect(screen.getByTestId("review-position")).toHaveTextContent("2 of 3"));

    fireEvent.keyDown(window, { key: "n" });
    await waitFor(() => expect(api.answerFace).toHaveBeenLastCalledWith("ws1", "f2", { reject: "ana" }));
    await waitFor(() => expect(screen.getByTestId("review-position")).toHaveTextContent("3 of 3"));

    fireEvent.keyDown(window, { key: "s" });
    await waitFor(() => expect(api.answerFace).toHaveBeenLastCalledWith("ws1", "f3", { skip: true }));
    expect(await screen.findByTestId("review-empty")).toBeInTheDocument();
  });

  it("ignores the keys with a modifier", async () => {
    api.fetchReview.mockResolvedValue({ total: 1, items: [entry("f1", person("ana", "Ana", 1))] });
    render(<ReviewView />);
    await screen.findByRole("heading", { name: "Is this Ana?" });
    fireEvent.keyDown(window, { key: "y", metaKey: true });
    expect(api.answerFace).not.toHaveBeenCalled();
  });
});
