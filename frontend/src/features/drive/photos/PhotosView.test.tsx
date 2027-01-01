/**
 * @file PhotosView.test.tsx
 * @description Tests the Photos view and its parts: zoom levels and their persistence, filters in the link, the empty state, the scrubber's slider semantics, the selection pill, zoom gestures and the Memories row.
 * Used by: Vitest.
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { useEffect } from "react";
import { StageToolsProvider as Registry, useRegisteredStageTools } from "@frameer/shell/stageTools";
import { makeItem } from "@/test-utils/items";
import { useItemsStore } from "@/stores/itemsStore";
import { useTrashedHereStore } from "@/stores/trashedHereStore";

const api = { fetchMedia: vi.fn(), fetchMediaSummary: vi.fn() };
vi.mock("@/api/photoFoldersApi", () => ({
  fetchPhotoFolders: vi.fn(async () => ({ folders: [{ id: "f1", name: "Photos", path: "Photos" }], isDefault: true, canManage: true })),
  savePhotoFolders: vi.fn(),
  subscribeToPhotoFolders: vi.fn(() => () => undefined),
}));
vi.mock("@/api/placesApi", () => ({
  fetchMediaPlaces: () => Promise.resolve({}),
}));
vi.mock("@/api/memoriesApi", () => ({
  fetchMemories: () => Promise.resolve([]),
  hideMemory: () => Promise.resolve(),
}));
vi.mock("@/api/mediaApi", () => ({
  fetchMedia: (...a: unknown[]) => api.fetchMedia(...a),
  fetchMediaSummary: (...a: unknown[]) => api.fetchMediaSummary(...a),
}));
vi.mock("@/stores/listingCache", () => ({
  readCachedListing: () => Promise.resolve(null),
  writeCachedListing: () => Promise.resolve(),
}));
const push = vi.fn();
const replace = vi.fn();
// One object for every render, as the real router is: the bar's tools are registered against it.
const router = { history: { push, replace } };
let search: Record<string, unknown> = {};
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => router,
  useSearch: () => search,
}));
vi.mock("@frameer/shell/AppLink", () => ({
  AppLink: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { PhotosView: View } = await import("./PhotosView");
const { StageToolsProvider } = await import("@frameer/shell/stageTools");
const { BarTools } = await import("@frameer/shell/BarTools");
const { useStageStatsStore } = await import("@/stores/stageStatsStore");

/** The view with the docked bar's tools beside it, as the shell draws them. */
function PhotosView() {
  return (
    <StageToolsProvider>
      <BarTools />
      <View />
    </StageToolsProvider>
  );
}

/** Moves the grouping to a level through the Group pill's menu. */
function pickZoom(name: string) {
  fireEvent.click(screen.getByRole("button", { name: /^Group/ }));
  fireEvent.click(within(screen.getByRole("menu", { name: "Zoom level" })).getByRole("menuitemradio", { name }));
}

/** Whether the Group pill names this level. */
function zoomIs(name: string): boolean {
  return screen.getByRole("button", { name: /^Group/ }).textContent?.includes(name) ?? false;
}

/** The Photo size slider's step. */
function sizeIs(step: number): boolean {
  return (screen.getByRole("slider", { name: "Photo size" }) as HTMLInputElement).value === String(step);
}
const { MemoriesRow } = await import("./MemoriesRow");
const { DateScrubber } = await import("./DateScrubber");
const { buildScrubber } = await import("./scrubberModel");
const { SelectionPill } = await import("@/items/SelectionPill");
const { useWorkspaceStore } = await import("@/stores/workspaceStore");
const { useSelectionStore } = await import("@/stores/selectionStore");
const { ZOOM_STORAGE_KEY } = await import("@/lib/photosZoom");
const { SIZE_STORAGE_KEY } = await import("@/lib/photosSize");
const { usePhotosContextStore } = await import("@/stores/photosContextStore");
const { usePhotoFoldersStore } = await import("@/stores/photoFoldersStore");

const photo = (id: string, day: number) =>
  makeItem({
    id,
    type: "file",
    name: `${id}.jpg`,
    mime: "image/jpeg",
    takenAt: `2026-03-${String(day).padStart(2, "0")} 10:00:00.000Z`,
    meta: { width: 150, height: 100 },
  });
const page = (items: unknown[]) => ({
  items,
  nextCursor: null,
  prevCursor: null,
});
const summary = {
  months: [
    { month: "2026-03", count: 2, cover: null },
    { month: "2025-01", count: 1, cover: null },
  ],
  total: 3,
  videos: 0,
  bytes: 0,
};

beforeAll(() => {
  for (const [name, value] of [
    ["offsetHeight", 700],
    ["offsetWidth", 1000],
    ["clientWidth", 1000],
    ["clientHeight", 700],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get: () => value,
    });
  }
  Element.prototype.getBoundingClientRect = () => ({
    width: 900,
    height: 700,
    top: 0,
    left: 0,
    right: 900,
    bottom: 700,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.requestAnimationFrame = (cb) =>
    setTimeout(() => cb(0), 0) as unknown as number;
});
afterAll(() => {
  for (const name of [
    "offsetHeight",
    "offsetWidth",
    "clientWidth",
    "clientHeight",
  ])
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
});

// A day of another year is labelled with its year, so what the days say depends on today. Only the date is fixed; timers run.
beforeAll(() => void vi.setSystemTime(new Date("2026-11-01T12:00:00Z")));
afterAll(() => void vi.useRealTimers());

beforeEach(() => {
  api.fetchMedia
    .mockReset()
    .mockResolvedValue(page([photo("a", 20), photo("b", 2)]));
  api.fetchMediaSummary
    .mockReset()
    .mockImplementation((_w: string, filter: string) =>
      Promise.resolve(filter === "videos" ? { ...summary, months: [], total: 0 } : summary),
    );
  push.mockReset();
  replace.mockReset();
  search = {};
  localStorage.clear();
  useSelectionStore.getState().clearSelection();
  useTrashedHereStore.setState({ ids: {} });
  useWorkspaceStore.setState({ currentWorkspaceId: "w" });
  // The folders store outlives a test: a test that loaded no folders must not leave the next one starting from them.
  usePhotoFoldersStore.setState({ workspace: "", loaded: false, folders: [], isDefault: true, canManage: false });
});

describe("PhotosView", () => {
  it("shows the days newest first with justified tiles and the count line", async () => {
    render(<PhotosView />);
    const days = await screen.findAllByTestId("photos-day");
    expect(days).toHaveLength(2);
    expect(
      within(days[0] as HTMLElement).getByRole("heading"),
    ).toHaveTextContent(/Mar 20$/);
    expect(
      within(days[1] as HTMLElement).getByRole("heading"),
    ).toHaveTextContent(/Mar 2$/);
    expect(api.fetchMedia).toHaveBeenCalledWith({
      workspace: "w",
      filter: "all",
    });
    expect(screen.getAllByTestId("photo-tile")).toHaveLength(2);
    await waitFor(() =>
      expect(useStageStatsStore.getState().text).toBe("3 photos"),
    );
  });

  it("puts every control in the docked bar and leaves no bar of its own under it", async () => {
    render(<PhotosView />);
    await screen.findAllByTestId("photo-tile");
    const tools = within(screen.getByRole("toolbar", { name: "Tools" }));
    expect(tools.getByRole("slider", { name: "Photo size" })).toBeInTheDocument();
    for (const name of [/^Group/, "Filter", "Select", "More"])
      expect(tools.getByRole("button", { name })).toBeInTheDocument();
    // Albums are a pane row, and Favorites a Filter choice: no switch, no star.
    expect(tools.queryByRole("group", { name: "Photos sections" })).toBeNull();
    expect(tools.queryByRole("button", { name: "Albums" })).toBeNull();
    expect(tools.queryByRole("button", { name: "Favorites" })).toBeNull();
    expect(screen.queryByTestId("photos-bar")).toBeNull();
    expect(screen.queryByRole("group", { name: "Show" })).toBeNull();
  });

  it("registers its tools once while the first pages and the summary arrive, not once per page", async () => {
    const registrations = vi.fn();
    function Recorder() {
      const tools = useRegisteredStageTools();
      useEffect(() => registrations(tools), [tools]);
      return null;
    }
    render(
      <Registry>
        <Recorder />
        <View />
      </Registry>,
    );
    await screen.findAllByTestId("photo-tile");
    await waitFor(() => expect(useStageStatsStore.getState().text).toBe("3 photos"));
    // One registration for the mounted view; a later one only for a change of state (menu open, filter, selection).
    expect(registrations.mock.calls.filter((c) => (c[0] as unknown[]).length > 0)).toHaveLength(1);
  });

  it("tells the status line how many photos and videos are here and how big they are, thousands separated", async () => {
    api.fetchMediaSummary.mockResolvedValue({
      months: [{ month: "2025-03", count: 13160, cover: null }],
      total: 13160,
      videos: 820,
      bytes: 48 * 1024 ** 3,
    });
    render(<PhotosView />);
    await waitFor(() =>
      expect(useStageStatsStore.getState().text).toBe("12,340 photos · 820 videos · 48 GB"),
    );
    // One request for the counts, none extra for the videos.
    expect(api.fetchMediaSummary.mock.calls.filter((c) => (c[2] ?? []).length === 0)).toHaveLength(1);
  });

  it("has a Places filter but no People filter, and one active filter that goes into the link", async () => {
    render(<PhotosView />);
    await screen.findAllByTestId("photo-tile");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const options = within(screen.getByRole("menu", { name: "Show" })).getAllByRole("menuitemradio");
    expect(options.map((c) => c.textContent)).toEqual([
      "All",
      "Favorites",
      "Videos",
      "Screenshots",
      "Places",
      "No location",
    ]);
    expect(options[0]).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Favorites" }));
    expect(push).toHaveBeenCalledWith(
      "/drive/photos?filter=favorites&zoom=days",
    );
  });

  it("reads the filter from the link and asks the server for it", async () => {
    search = { filter: "screenshots" };
    render(<PhotosView />);
    await waitFor(() =>
      expect(api.fetchMedia).toHaveBeenCalledWith({
        workspace: "w",
        filter: "screenshots",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    expect(screen.getByRole("menuitemradio", { name: "Screenshots" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("switches zoom level, stores it and starts from the stored one", async () => {
    const { unmount } = render(<PhotosView />);
    await screen.findAllByTestId("photo-tile");
    pickZoom("Months");
    expect(localStorage.getItem(ZOOM_STORAGE_KEY)).toBe("months");
    expect(zoomIs("Months")).toBe(true);
    expect(await screen.findAllByTestId("period-card")).toHaveLength(2);
    unmount();
    render(<PhotosView />);
    expect(zoomIs("Months")).toBe(true);
  });

  it("changes the photo size with the slider, stores it and keeps the grouping", async () => {
    const { unmount } = render(<PhotosView />);
    await screen.findAllByTestId("photo-tile");
    const heightOf = () => Number.parseInt(screen.getAllByTestId("photos-row")[0]?.style.height ?? "0", 10);
    const before = heightOf();
    fireEvent.change(screen.getByRole("slider", { name: "Photo size" }), { target: { value: "0" } });
    expect(localStorage.getItem(SIZE_STORAGE_KEY)).toBe("0");
    expect(zoomIs("Days")).toBe(true);
    await waitFor(() => expect(heightOf()).toBeLessThan(before));
    unmount();
    render(<PhotosView />);
    expect(sizeIs(0)).toBe(true);
  });

  it("steps the photo size with Ctrl+wheel and Cmd +, and Z still cycles the grouping", async () => {
    render(<PhotosView />);
    await screen.findAllByTestId("photo-tile");
    const grid = screen.getByRole("grid", { name: "Photos" });
    fireEvent.wheel(grid.closest("section") as HTMLElement, {
      ctrlKey: true,
      deltaY: 120,
    });
    await waitFor(() => expect(sizeIs(0)).toBe(true));
    const link = () => screen.getAllByTestId("photo-tile")[0]?.querySelector("a") as HTMLElement;
    fireEvent.keyDown(link(), { key: "+", metaKey: true });
    await waitFor(() => expect(sizeIs(1)).toBe(true));
    expect(zoomIs("Days")).toBe(true);
    fireEvent.keyDown(link(), { key: "z" });
    await waitFor(() => expect(zoomIs("All")).toBe(true));
    expect(sizeIs(1)).toBe(true);
  });

  it("selects with the circle, shows the pill with the count and clears on Escape", async () => {
    render(<PhotosView />);
    await screen.findAllByTestId("photo-tile");
    fireEvent.click(screen.getByRole("button", { name: "Select a.jpg" }));
    fireEvent.click(screen.getByRole("button", { name: "Select b.jpg" }));
    expect(
      screen.getByRole("status", { name: "2 selected" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull(); // sharing several photos is not built
    fireEvent.keyDown(
      screen.getAllByTestId("photo-tile")[0]?.querySelector("a") as HTMLElement,
      { key: "Escape" },
    );
    expect(screen.queryByTestId("selection-pill")).toBeNull();
  });

  it("selects every loaded photo with Ctrl+A and trashes the selection with Delete or Ctrl+Backspace, like Drive's lists", async () => {
    const trash = vi.spyOn(useItemsStore.getState(), "trashItem").mockResolvedValue(undefined as never);
    render(<PhotosView />);
    const tiles = await screen.findAllByTestId("photo-tile");
    const link = tiles[0]?.querySelector("a") as HTMLElement;
    fireEvent.keyDown(link, { key: "a", ctrlKey: true });
    expect(screen.getByRole("status", { name: `${tiles.length} selected` })).toBeInTheDocument();
    fireEvent.keyDown(link, { key: "Delete" });
    await waitFor(() => expect(trash).toHaveBeenCalledTimes(tiles.length));
    expect(screen.queryByTestId("selection-pill")).toBeNull();
    trash.mockRestore();
  });

  it("trashes the photo the keyboard is on with Ctrl+Backspace when nothing is selected", async () => {
    const trash = vi.spyOn(useItemsStore.getState(), "trashItem").mockResolvedValue(undefined as never);
    render(<PhotosView />);
    const tiles = await screen.findAllByTestId("photo-tile");
    fireEvent.keyDown(tiles[0]?.querySelector("a") as HTMLElement, { key: "Backspace", metaKey: true });
    await waitFor(() => expect(trash).toHaveBeenCalledTimes(1));
    trash.mockRestore();
  });

  it("says so when there is nothing yet", async () => {
    api.fetchMedia.mockResolvedValue(page([]));
    api.fetchMediaSummary.mockResolvedValue({ months: [], total: 0 });
    render(<PhotosView />);
    expect(await screen.findByTestId("photos-empty")).toHaveTextContent(
      "Photos you upload appear here",
    );
  });

  it("draws the photos that arrive while the empty state shows", async () => {
    // A browser reports the size of an observed element once more when it leaves the page: 0.
    const observers = new Set<(entries: unknown[]) => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly report: (entries: unknown[]) => void) {}
        observe() {
          observers.add(this.report);
        }
        unobserve() {}
        disconnect() {
          observers.delete(this.report);
        }
      },
    );
    const rect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.isConnected ? rect.call(this) : new DOMRect();
    });
    try {
      api.fetchMedia.mockResolvedValue(page([]));
      api.fetchMediaSummary.mockResolvedValue({ months: [], total: 0, videos: 0, bytes: 0 });
      render(<PhotosView />);
      await screen.findByTestId("photos-empty");
      await act(async () => {
        for (const report of observers) report([]);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      api.fetchMedia.mockResolvedValue(page([photo("a", 20), photo("b", 2)]));
      api.fetchMediaSummary.mockResolvedValue(summary);
      act(() => usePhotosContextStore.getState().changed());
      expect(await screen.findAllByTestId("photo-tile")).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
      vi.mocked(Element.prototype.getBoundingClientRect).mockRestore();
    }
  });

  it("says it shows the Photos folder, with Upload and Choose folders, when there is none", async () => {
    const folders = await import("@/api/photoFoldersApi");
    vi.mocked(folders.fetchPhotoFolders).mockResolvedValueOnce({ folders: [], isDefault: true, canManage: true });
    api.fetchMedia.mockResolvedValue(page([]));
    api.fetchMediaSummary.mockResolvedValue({ months: [], total: 0 });
    render(<PhotosView />);
    const empty = await screen.findByTestId("photos-no-folder");
    expect(empty).toHaveTextContent("Photos shows the Photos folder.");
    expect(screen.getByRole("button", { name: "Upload" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose folders" })).toBeTruthy();
  });

  it("shows a quiet error with Retry when the first page fails", async () => {
    api.fetchMedia.mockRejectedValueOnce(new Error("down"));
    render(<PhotosView />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findAllByTestId("photo-tile")).toHaveLength(2);
  });
});

describe("DateScrubber", () => {
  const model = buildScrubber([
    { month: "2026-10", count: 5 },
    { month: "2025-03", count: 3 },
  ]);

  it("is a labelled nav with one slider that reads the month and steps with the arrows", () => {
    const onJump = vi.fn();
    render(<DateScrubber model={model} current="2026-10" onJump={onJump} />);
    const nav = screen.getByRole("navigation", { name: "Jump to date" });
    const slider = within(nav).getByRole("slider");
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("October 2026"),
    );
    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(onJump).toHaveBeenLastCalledWith("2025-03");
    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(onJump).toHaveBeenLastCalledWith("2025-03");
  });
});

describe("SelectionPill (photos)", () => {
  it("offers Share only for one photo, Download and Delete, and no Move or Tag", () => {
    const commands = {
      share: vi.fn(),
      download: vi.fn(),
      trash: vi.fn(),
    } as never;
    const one = [photo("a", 1)];
    const { rerender } = render(
      <SelectionPill
        photos
        items={one}
        commands={commands}
        onClear={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tag" })).toBeNull();
    rerender(
      <SelectionPill
        photos
        items={[...one, photo("b", 2)]}
        commands={commands}
        onClear={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  });
});

describe("MemoriesRow", () => {
  const memories = [
    {
      id: "1",
      kind: "on-this-day" as const,
      kicker: "On this day",
      title: "13 October 2023",
      cover: null,
      itemCount: 4,
      startAt: "2023-10-12 00:00:00.000Z",
      endAt: "2023-10-15 00:00:00.000Z",
    },
    {
      id: "2",
      kind: "trip" as const,
      kicker: "Trip",
      title: "Lisbon, May 2026",
      cover: null,
      itemCount: 214,
      startAt: "2026-05-09 00:00:00.000Z",
      endAt: "2026-05-17 00:00:00.000Z",
    },
  ];

  it("draws labelled cards with kicker and title, and nothing at all without memories", () => {
    const onOpen = vi.fn();
    const onSeeAll = vi.fn();
    const { container, rerender } = render(
      <MemoriesRow memories={memories} onOpen={onOpen} onSeeAll={onSeeAll} />,
    );
    expect(
      screen.getByRole("region", { name: "Memories" }),
    ).toBeInTheDocument();
    const trip = screen.getByRole("button", {
      name: "Lisbon, May 2026 Trip · 214 photos",
    });
    expect(trip).toHaveTextContent("Lisbon, May 2026");
    fireEvent.click(trip);
    expect(onOpen).toHaveBeenCalledWith(memories[1]);
    fireEvent.click(screen.getByRole("button", { name: "See all" }));
    expect(onSeeAll).toHaveBeenCalled();
    rerender(<MemoriesRow memories={[]} onOpen={onOpen} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("SelectionPill (photos, phone)", () => {
  it("keeps four icons and puts Download (and Send) with their words in a More sheet", async () => {
    vi.resetModules();
    vi.doMock("@frameer/shell/useShellMode", () => ({ useIsMobile: () => true, useIsCompact: () => true }));
    const { SelectionPill: PhoneSelectionPill } = await import("@/items/SelectionPill");
    const commands = { share: vi.fn(), download: vi.fn(), trash: vi.fn(), toggleStar: vi.fn() } as never;
    render(<PhoneSelectionPill photos items={[photo("a", 1), photo("b", 2)]} commands={commands} onClear={() => undefined} onAddToAlbum={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    expect(screen.getByRole("button", { name: "Favorite" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const download = await screen.findByRole("menuitem", { name: "Download" });
    expect(screen.getByText("2 photos selected")).toBeInTheDocument();
    fireEvent.click(download);
    expect((commands as { download: ReturnType<typeof vi.fn> }).download).toHaveBeenCalledTimes(1);
    vi.doUnmock("@frameer/shell/useShellMode");
  });
});
