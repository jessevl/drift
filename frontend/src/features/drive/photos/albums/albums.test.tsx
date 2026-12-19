/**
 * @file albums.test.tsx
 * @description Album UI units: the facts the lists read, the picker (recent first, smart albums not offered, "New album…" first, one add call with an undo), reorder math of the album list, the place picker of the rule builder, and the albums page.
 * Used by: Vitest.
 */
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { chooseOption } from "@/test-utils/select";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";

const api = {
  fetchAlbumItems: vi.fn(),
  editAlbum: vi.fn(),
  fetchAlbumCounts: vi.fn(),
  searchCities: vi.fn(),
};
vi.mock("@/api/albumsApi", () => ({
  fetchAlbumItems: (...a: unknown[]) => api.fetchAlbumItems(...a),
  editAlbum: (...a: unknown[]) => api.editAlbum(...a),
  fetchAlbumCounts: (...a: unknown[]) => api.fetchAlbumCounts(...a),
  setAlbumCover: vi.fn(),
}));
vi.mock("@/api/placesApi", () => ({
  searchCities: (...a: unknown[]) => api.searchCities(...a),
}));
const toast = vi.fn();
vi.mock("@frameer/components", () => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  useToastStore: { getState: () => ({ addToast: (t: unknown) => toast(t) }) },
}));
const create = vi.fn();
vi.mock("@/sync/adapter", () => ({
  offlineCreateItem: (...a: unknown[]) => create(...a),
  offlineUpdateItem: vi.fn(),
}));
const settled = vi.fn(async () => undefined);
vi.mock("@/lib/syncSettled", () => ({ syncSettled: () => settled() }));
const router = { history: { push: vi.fn() } };
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => router,
  useSearch: () => ({}),
}));
vi.mock("@frameer/shell/AppLink", () => ({
  AppLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { albumName, albumStatusText, cardText, countText, downloadQuestion, isSmartAlbum } = await import("@/items/albums/albumFacts");
const { useAlbumFigures } = await import("@/items/albums/useAlbumFigures");
const { AlbumPicker } = await import("@/items/albums/AlbumPicker");
const { AlbumsPage: Page } = await import("./AlbumsPage");
const { StageToolsProvider } = await import("@frameer/shell/stageTools");
const { BarTools } = await import("@frameer/shell/BarTools");
const { useStageStatsStore } = await import("@/stores/stageStatsStore");

/** The page with the docked bar's tools beside it, as the shell draws them. */
function AlbumsPage() {
  return (
    <StageToolsProvider>
      <BarTools />
      <Page />
    </StageToolsProvider>
  );
}
const { GeoEditor } = await import("@/items/smart/GeoEditor");
const { useAlbumItems } = await import("./useAlbumItems");
const { useAlbumPickerStore } = await import("@/stores/albumPickerStore");
const { useItemsStore } = await import("@/stores/itemsStore");
const { useWorkspaceStore } = await import("@/stores/workspaceStore");

const album = (id: string, name: string, updated: string, excerpt = "Album") =>
  makeItem({ id, type: "album", name: `${name}.dalbum`, excerpt, updated });
const photo = (id: string) => makeItem({ id, type: "file", name: `${id}.jpg`, mime: "image/jpeg" });

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  toast.mockReset();
  create.mockReset();
  useAlbumPickerStore.getState().close();
  useItemsStore.setState({
    byId: {
      a: album("a", "Lisbon", "2026-05-01 10:00:00.000Z"),
      b: album("b", "Autumn", "2026-10-01 10:00:00.000Z"),
      s: album("s", "Favourites", "2026-10-05 10:00:00.000Z", "Smart album · Photos · starred"),
    },
  });
});

describe("album facts", () => {
  it("tells smart albums by their excerpt and names them without the extension", () => {
    expect(isSmartAlbum({ excerpt: "Smart album · Photos · starred" })).toBe(true);
    expect(isSmartAlbum({ excerpt: "Album" })).toBe(false);
    expect(albumName({ name: "Lisbon.dalbum", type: "album" })).toBe("Lisbon");
  });

  it("writes counts the way the lists do", () => {
    expect(countText(1, false)).toBe("1 photo");
    expect(countText(214, false)).toBe("214 photos");
    expect(countText(1000, true)).toBe("1,000+ photos");
  });

  it("adds the size to a card and the videos to the header line", () => {
    expect(cardText(248, false, 1.2 * 1024 ** 3)).toBe("248 photos · 1.2 GB");
    expect(cardText(1000, true, 4.1 * 1024 ** 3)).toBe("1,000+ photos · 4.1 GB+");
    expect(downloadQuestion(248, false, 1.2 * 1024 ** 3)).toBe("Download 248 photos · 1.2 GB?");
    expect(cardText(3, false)).toBe("3 photos");
    expect(albumStatusText(248, 12, false, 1.2 * 1024 ** 3)).toBe("236 photos · 12 videos · 1.2 GB");
    expect(albumStatusText(1, 1, false, 5000)).toBe("1 video · 4.9 KB");
    expect(albumStatusText(0, 0, false, 0)).toBe("0 photos");
    expect(albumStatusText(1000, 12, true, 4.1 * 1024 ** 3)).toBe("988+ photos · 12+ videos · 4.1 GB+");
  });
});

describe("AlbumPicker", () => {
  it("is closed until photos wait, lists manual albums most recent first and leaves smart ones out", () => {
    render(<AlbumPicker />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => useAlbumPickerStore.getState().request([photo("p1"), photo("p2")]));
    expect(screen.getByRole("dialog", { name: "Add to album" })).toBeInTheDocument();
    const rows = screen.getAllByRole("button").map((b) => b.textContent ?? "");
    const at = (name: string) => rows.findIndex((row) => row.startsWith(name));
    expect(at("Autumn")).toBeGreaterThan(-1);
    expect(at("Autumn")).toBeLessThan(at("Lisbon"));
    expect(at("Favourites")).toBe(-1);
    expect(screen.getByRole("button", { name: /New album/ })).toBeInTheDocument();
  });

  it("filters by what is typed and adds every photo in one call, offering Undo", async () => {
    api.editAlbum.mockResolvedValue({ added: 2, removed: 0, count: 2 });
    render(<AlbumPicker />);
    act(() => useAlbumPickerStore.getState().request([photo("p1"), photo("p2")]));
    fireEvent.change(screen.getByLabelText("Search albums"), { target: { value: "lis" } });
    expect(screen.queryByRole("button", { name: /^Autumn/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Lisbon/ }));
    await waitFor(() => expect(api.editAlbum).toHaveBeenCalledWith("a", { add: ["p1", "p2"] }));
    expect(api.editAlbum).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    const shown = toast.mock.calls[0]?.[0] as { message: string; onUndo?: () => void };
    expect(shown.message).toBe("Added 2 photos to Lisbon");
    api.editAlbum.mockResolvedValue({ added: 0, removed: 2, count: 0 });
    shown.onUndo?.();
    expect(api.editAlbum).toHaveBeenLastCalledWith("a", { remove: ["p1", "p2"] });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("makes a new album from the typed name and adds the photos to it", async () => {
    create.mockResolvedValue(album("n", "Trip", "2026-10-18 10:00:00.000Z"));
    api.editAlbum.mockResolvedValue({ added: 1, removed: 0, count: 1 });
    render(<AlbumPicker />);
    act(() => useAlbumPickerStore.getState().request([photo("p1")]));
    fireEvent.change(screen.getByLabelText("Search albums"), { target: { value: "Trip" } });
    fireEvent.click(screen.getByRole("button", { name: "New album “Trip”" }));
    await waitFor(() => expect(api.editAlbum).toHaveBeenCalledWith("n", { add: ["p1"] }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: "album", name: "Trip" }));
  });

  it("shows how many photos each album holds, from the server's counts (the item rows carry none)", async () => {
    useWorkspaceStore.setState({ currentWorkspaceId: "w" });
    api.fetchAlbumCounts.mockResolvedValue({ a: { count: 56, capped: false }, b: { count: 1, capped: false } });
    render(<AlbumPicker />);
    act(() => useAlbumPickerStore.getState().request([photo("p1")]));
    expect(await screen.findByRole("button", { name: /^Lisbon.*56 photos/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Autumn.*1 photo$/ })).toBeInTheDocument();
    useWorkspaceStore.setState({ currentWorkspaceId: null });
  });

  it("asks for a name first when nothing was typed: New album… opens the New album dialog with the photos", async () => {
    const { useNewAlbumStore } = await import("@/stores/newAlbumStore");
    render(<AlbumPicker />);
    act(() => useAlbumPickerStore.getState().request([photo("p1"), photo("p2")]));
    fireEvent.click(screen.getByRole("button", { name: "New album…" }));
    expect(create).not.toHaveBeenCalled();
    expect(useNewAlbumStore.getState().request).toMatchObject({ kind: "album", photos: ["p1", "p2"] });
    expect(screen.queryByRole("dialog")).toBeNull();
    useNewAlbumStore.getState().close();
  });

  it("closes with Escape", () => {
    render(<AlbumPicker />);
    act(() => useAlbumPickerStore.getState().request([photo("p1")]));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("useAlbumItems", () => {
  it("moves a photo in front of another, or to the end, in the loaded list", async () => {
    api.fetchAlbumItems.mockResolvedValue({
      items: ["x", "y", "z"].map(photo),
      nextCursor: null,
      album: { id: "a", kind: "manual", sort: "manual", cover: "" },
    });
    const { result } = renderHook(() => useAlbumItems("a"));
    await waitFor(() => expect(result.current.items).toHaveLength(3));
    act(() => result.current.moveLocally("z", "x"));
    expect(result.current.items.map((i) => i.id)).toEqual(["z", "x", "y"]);
    act(() => result.current.moveLocally("z", ""));
    expect(result.current.items.map((i) => i.id)).toEqual(["x", "y", "z"]);
    act(() => result.current.moveLocally("x", "nope"));
    expect(result.current.items.map((i) => i.id)).toEqual(["x", "y", "z"]);
  });

  it("asks again once the sync queue has sent the album, when it was made here a moment ago", async () => {
    api.fetchAlbumItems.mockReset();
    api.fetchAlbumItems.mockRejectedValueOnce(new Error("404")).mockResolvedValue({
      items: ["x"].map(photo),
      nextCursor: null,
      album: { id: "n", kind: "smart", sort: "taken", cover: "" },
    });
    settled.mockClear();
    const { result } = renderHook(() => useAlbumItems("n"));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(settled).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe(false);
  });

  it("drops deleted photos at once and puts them back in their places on Undo", async () => {
    api.fetchAlbumItems.mockResolvedValue({
      items: ["x", "y", "z"].map(photo),
      nextCursor: null,
      album: { id: "a", kind: "manual", sort: "manual", cover: "" },
    });
    const { result } = renderHook(() => useAlbumItems("a"));
    await waitFor(() => expect(result.current.items).toHaveLength(3));
    let putBack = () => {};
    act(() => {
      putBack = result.current.removeLocally(["x", "z"]);
    });
    expect(result.current.items.map((i) => i.id)).toEqual(["y"]);
    act(() => putBack());
    expect(result.current.items.map((i) => i.id)).toEqual(["x", "y", "z"]);
  });
});

describe("useAlbumFigures", () => {
  it("asks for this album's figures and asks again when the loaded photos change", async () => {
    api.fetchAlbumCounts.mockResolvedValue({ a: { count: 5, capped: false, bytes: 100, videos: 1, cover: null } });
    const { result, rerender } = renderHook(({ key }) => useAlbumFigures("w", "a", key), { initialProps: { key: "3|false" } });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current?.count).toBe(5));
    expect(api.fetchAlbumCounts).toHaveBeenCalledWith("w", ["a"]);
    rerender({ key: "4|false" });
    await waitFor(() => expect(api.fetchAlbumCounts).toHaveBeenCalledTimes(2));
  });
});

describe("AlbumsPage", () => {
  it("shows one card per album with its count and a badge for smart ones, from one counts request", async () => {
    useWorkspaceStore.setState({ currentWorkspaceId: "w" });
    api.fetchAlbumCounts.mockResolvedValue({
      a: { count: 214, capped: false, bytes: 1.2 * 1024 ** 3, videos: 3, cover: null },
      b: { count: 1, capped: false, bytes: 0, videos: 0, cover: null },
      s: { count: 1000, capped: true, bytes: 4.1 * 1024 ** 3, videos: 0, cover: null },
    });
    render(<AlbumsPage />);
    expect(await screen.findByRole("link", { name: "Lisbon, 214 photos · 1.2 GB" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Autumn, 1 photo" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Favourites, 1,000+ photos · 4.1 GB+, smart album" })).toBeInTheDocument();
    expect(api.fetchAlbumCounts).toHaveBeenCalledTimes(1);
    // One New album button with a chevron; no Timeline | Albums switch (the pane's Albums row leads here).
    expect(screen.getByRole("button", { name: "New album" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More kinds of album" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Timeline" })).toBeNull();
    expect(useStageStatsStore.getState().text).toBe("3 albums");
  });

  it("opens the New album dialog from the button and from the chevron's menu", async () => {
    useWorkspaceStore.setState({ currentWorkspaceId: "w" });
    api.fetchAlbumCounts.mockResolvedValue({});
    const { useNewAlbumStore } = await import("@/stores/newAlbumStore");
    render(<AlbumsPage />);
    fireEvent.click(screen.getByRole("button", { name: "New album" }));
    expect(useNewAlbumStore.getState().request).toEqual({ kind: "album", parent: undefined });
    fireEvent.click(screen.getByRole("button", { name: "More kinds of album" }));
    expect(screen.getByRole("menuitem", { name: "Album" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Smart album" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Album group" }));
    expect(useNewAlbumStore.getState().request?.kind).toBe("group");
    useNewAlbumStore.getState().close();
  });

  it("gives a card the item menu: right click, the … button and the rename field in place", async () => {
    useWorkspaceStore.setState({ currentWorkspaceId: "w" });
    api.fetchAlbumCounts.mockResolvedValue({ a: { count: 214, capped: false, bytes: 0, videos: 0, cover: null } });
    const { useItemMenuStore } = await import("@/stores/itemMenuStore");
    const { useRenameStore } = await import("@/stores/renameStore");
    render(<AlbumsPage />);
    const card = await screen.findByRole("link", { name: /^Lisbon/ });
    fireEvent.contextMenu(card);
    expect(useItemMenuStore.getState().overlay?.items.map((item) => item.id)).toEqual(["a"]);
    useItemMenuStore.getState().close();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Lisbon.dalbum" }));
    expect(useItemMenuStore.getState().overlay?.kind).toBe("menu");
    useItemMenuStore.getState().close();
    act(() => useRenameStore.getState().start("a"));
    expect(screen.getByRole("textbox", { name: "Rename Lisbon.dalbum" })).toHaveValue("Lisbon");
    act(() => useRenameStore.getState().stop());
  });

  it("says so when there are no albums, once the counts are in, and holds the places of the cards until then", async () => {
    useItemsStore.setState({ byId: {} });
    api.fetchAlbumCounts.mockResolvedValue({});
    render(<AlbumsPage />);
    // Until the answer is there the page shows card places and a drop tile, so nothing moves when the albums arrive.
    expect(screen.queryByTestId("albums-empty")).toBeNull();
    expect(screen.getAllByTestId("album-card-skeleton").length).toBeGreaterThan(0);
    expect(await screen.findByTestId("albums-empty")).toBeInTheDocument();
  });

  it("keeps card places while the counts know albums the tree has not delivered yet", async () => {
    useItemsStore.setState({ byId: {} });
    api.fetchAlbumCounts.mockResolvedValue({ a: { count: 1, capped: false, bytes: 0, videos: 0, cover: null } });
    render(<AlbumsPage />);
    await waitFor(() => expect(api.fetchAlbumCounts).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByTestId("albums-empty")).toBeNull();
    expect(screen.getAllByTestId("album-card-skeleton").length).toBeGreaterThan(0);
  });
});

describe("GeoEditor", () => {
  it("shows Pick a place until a city is chosen, then keeps the distance", async () => {
    api.searchCities.mockResolvedValue([
      { city: "Lisbon", country: "Portugal", countryCode: "PT", lat: 38.72, lon: -9.14, population: 500000 },
    ]);
    const onChange = vi.fn();
    render(<GeoEditor label="Place is near" value={{ lat: 0, lon: 0, radiusKm: 50, label: "" }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Place is near: place" }));
    expect(screen.getByRole("button", { name: "Place is near: place" })).toHaveTextContent("Pick a place");
    fireEvent.change(screen.getByLabelText("Search a city"), { target: { value: "lisb" } });
    fireEvent.click(await screen.findByRole("button", { name: /Lisbon/ }));
    expect(onChange).toHaveBeenCalledWith({ lat: 38.72, lon: -9.14, radiusKm: 50, label: "Lisbon, Portugal" });
    chooseOption(screen.getByLabelText("Place is near: distance"), "100");
    expect(onChange).toHaveBeenLastCalledWith({ lat: 0, lon: 0, radiusKm: 100, label: "" });
  });
});

describe("Albums page order and search matches", () => {
  it("orders by recent change, name, or creation", async () => {
    const { orderAlbums } = await import("./albumLists");
    const a = { ...album("a", "Zoo", "2026-03-01"), created: "2026-01-01" };
    const b = { ...album("b", "Apple", "2026-01-01"), created: "2026-02-01" };
    expect(orderAlbums([b, a], "recent").map((x) => x.id)).toEqual(["a", "b"]);
    expect(orderAlbums([a, b], "name").map((x) => x.id)).toEqual(["b", "a"]);
    expect(orderAlbums([a, b], "date").map((x) => x.id)).toEqual(["b", "a"]);
  });

  it("finds albums by every word of the query, plural or not", async () => {
    const { matchAlbums } = await import("./albumLists");
    const list = [album("a", "Kid", "2026-01-01"), album("b", "Lisbon 2024", "2026-01-01"), album("c", "Skiing", "2026-01-01")];
    expect(matchAlbums(list, "kids").map((x) => x.id)).toEqual(["a"]);
    expect(matchAlbums(list, "lisbon 2024").map((x) => x.id)).toEqual(["b"]);
    expect(matchAlbums(list, "lisbon sk")).toEqual([]);
    expect(matchAlbums(list, "  ")).toEqual([]);
  });
});
