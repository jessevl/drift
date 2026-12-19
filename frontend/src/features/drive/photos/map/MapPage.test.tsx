/**
 * @file MapPage.test.tsx
 * @description The map page with Leaflet replaced by a stand-in (jsdom has no layout): the Places list and its footer, the year chips and the Filter writing the link, a click on a cluster framing it and opening the sheet with all of its photos, a place of the list opening its sheet, "Open in timeline", the pin flow for photos waiting for a position, and the background waiting for the setting.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";

const api = { fetchGeo: vi.fn(), fetchGeoList: vi.fn(), fetchGeoPlaces: vi.fn(), setMediaLocation: vi.fn(), fetchPhotosSettings: vi.fn(), fetchMediaSummary: vi.fn() };
vi.mock("@/api/mapApi", () => ({
  fetchGeo: (...a: unknown[]) => api.fetchGeo(...a),
  fetchGeoList: (...a: unknown[]) => api.fetchGeoList(...a),
  fetchGeoPlaces: (...a: unknown[]) => api.fetchGeoPlaces(...a),
  setMediaLocation: (...a: unknown[]) => api.setMediaLocation(...a),
}));
vi.mock("@/api/packsApi", () => ({ fetchPhotosSettings: () => api.fetchPhotosSettings() }));
vi.mock("@/api/mediaApi", () => ({ fetchMediaSummary: (...a: unknown[]) => api.fetchMediaSummary(...a), fetchMedia: vi.fn() }));
vi.mock("@/stores/listingCache", () => ({ readCachedListing: () => Promise.resolve(null), writeCachedListing: () => Promise.resolve() }));
vi.mock("@frameer/components", () => ({ toastError: vi.fn(), toastSuccess: vi.fn(), useToastStore: () => ({}) }));
const push = vi.fn();
const replace = vi.fn();
const router = { history: { push, replace } };
let search: Record<string, unknown> = {};
vi.mock("@tanstack/react-router", () => ({ useRouter: () => router, useSearch: () => search }));
vi.mock("@frameer/shell/AppLink", () => ({ AppLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/items/actions/useItemCommands", () => ({ useItemCommands: () => ({}) }));
vi.mock("@/items/children/Thumb", () => ({ Thumb: () => null }));

const fitBox = vi.fn();
type CanvasProps = {
  clusters: { key: string; count: number; place?: string; box: number[]; cover: unknown; lat: number; lon: number }[];
  background: string;
  picking: boolean;
  initialView?: { center: number[]; zoom: number } | null;
  ref?: { current: unknown };
  onViewport: (v: { bbox: number[]; zoom: number; center: [number, number] }) => void;
  onCluster: (c: CanvasProps["clusters"][number]) => void;
  onPick: (lat: number, lon: number) => void;
};
let canvas: CanvasProps | null = null;
vi.mock("./MapCanvas", async () => {
  const React = await import("react");
  return {
    MapCanvas: (props: CanvasProps) => {
      canvas = props;
      React.useImperativeHandle(props.ref as React.Ref<unknown>, () => ({ zoomIn: vi.fn(), zoomOut: vi.fn(), fitBox }), []);
      const { onViewport } = props;
      React.useEffect(() => onViewport({ bbox: [-10, 30, 10, 50], zoom: 5, center: [40, 0] }), [onViewport]);
      return (
        <div data-testid="map-stub">
          {props.clusters.map((c) => (
            <button key={c.key} onClick={() => props.onCluster(c)}>
              {`${c.place ?? "cluster"} ${c.count}`}
            </button>
          ))}
        </div>
      );
    },
  };
});

const { default: MapPage } = await import("./MapPage");
const { StageToolsProvider } = await import("@frameer/shell/stageTools");
const { BarTools } = await import("@frameer/shell/BarTools");
const { useWorkspaceStore } = await import("@/stores/workspaceStore");
const { useLocationStore } = await import("@/stores/locationStore");
const { useStageStatsStore } = await import("@/stores/stageStatsStore");

const cover = (id: string) => makeItem({ id, type: "file", name: `${id}.jpg`, mime: "image/jpeg", takenAt: "2026-05-12 10:00:00.000Z", thumbs: { s: id } });
const sintra = { key: "9:60", lat: 38.8, lon: -9.4, count: 312, place: "Sintra, Portugal", cover: cover("c1"), box: [-9.5, 38.7, -9.3, 38.9] };
const porto = { key: "9:61", lat: 41.15, lon: -8.6, count: 201, place: "Porto, Portugal", cover: cover("c2"), box: [-8.7, 41, -8.5, 41.2] };
const places = [
  { key: "PT", label: "Portugal", count: 513, box: [-9.5, 38.7, -8.5, 41.2], children: [{ key: "PT|11", label: "Lisbon", count: 312, box: [-9.5, 38.7, -9.3, 38.9], children: [{ key: "PT|11|1", label: "Sintra", count: 312, box: [-9.5, 38.7, -9.3, 38.9] }] }] },
  { key: "NL", label: "Netherlands", count: 100, box: [4, 52, 5, 53], children: [] },
];

function shell() {
  return (
    <StageToolsProvider>
      <BarTools />
      <MapPage />
    </StageToolsProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  search = {};
  canvas = null;
  useLocationStore.setState({ request: null, pin: null });
  useWorkspaceStore.setState({ currentWorkspaceId: "w1" });
  api.fetchGeo.mockResolvedValue({ clusters: [sintra, porto], points: [], total: 513 });
  api.fetchGeoPlaces.mockResolvedValue({ places, unplaced: 2914 });
  api.fetchGeoList.mockResolvedValue({ items: [cover("p1"), cover("p2")], count: 312, from: "2026-11-08 10:00:00.000Z", to: "2026-11-09 12:00:00.000Z", place: "Sintra, Portugal" });
  api.fetchPhotosSettings.mockResolvedValue({ canManage: false, service: { enabled: false }, basemap: { mode: "osm" } });
  api.fetchMediaSummary.mockResolvedValue({ months: [{ month: "2026-05", count: 3, cover: null }, { month: "2025-02", count: 1, cover: null }, { month: "2024-01", count: 1, cover: null }, { month: "2022-07", count: 1, cover: null }], total: 6, videos: 0, bytes: 0 });
});

/** Opens the full Places list (the overlay the Places button shows) once the places have arrived. */
const ready = async () => {
  await waitFor(() => expect(api.fetchGeoPlaces).toHaveBeenCalled());
  if (!screen.queryByRole("complementary", { name: "Places list" })) fireEvent.click(screen.getByRole("button", { name: "Places" }));
  await waitFor(() => expect(screen.getByText("Portugal")).toBeInTheDocument());
};

describe("MapPage", () => {
  it("lists countries, regions and cities with counts, and links the no-location hint to its filter", async () => {
    render(shell());
    await ready();
    const list = screen.getByRole("complementary", { name: "Places list" });
    expect(within(list).getByText("513")).toBeInTheDocument();
    expect(within(list).queryByText("Sintra")).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: "Expand Portugal" }));
    fireEvent.click(within(list).getByRole("button", { name: "Expand Lisbon" }));
    expect(within(list).getByText("Sintra")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Set a location for them" })).toHaveAttribute("href", "/drive/photos?filter=nolocation");
    await waitFor(() => expect(useStageStatsStore.getState().text).toBe("613 photos with a location in 2 countries"));
  });

  it("names the years in the bar's Year menu and writes the choice into the link", async () => {
    render(shell());
    await waitFor(() => expect(api.fetchMediaSummary).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "Year" }));
    const menu = await screen.findByRole("menu", { name: "Year" });
    expect(within(menu).getAllByRole("menuitemradio").map((b) => b.textContent)).toEqual(["All years", "2026", "2025", "2024", "Earlier"]);
    expect(within(menu).getByRole("menuitemradio", { name: "All years" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "2025" }));
    expect(replace).toHaveBeenCalledWith("/drive/photos/map?year=2025");
  });

  it("searches places in a small dropdown and flies to the one chosen; the panel and the hint are quiet until asked for", async () => {
    render(shell());
    await waitFor(() => expect(api.fetchGeoPlaces).toHaveBeenCalled());
    expect(screen.queryByRole("complementary", { name: "Places list" })).toBeNull();
    const field = screen.getByRole("combobox", { name: "Search places" });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "sint" } });
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Sintra, Lisbon312"]);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(fitBox).toHaveBeenCalledWith([-9.5, 38.7, -9.3, 38.9]);
    expect(await screen.findByTestId("cell-sheet")).toBeInTheDocument();
  });

  it("opens the full list from the Places button, closes it with Escape and after a pick", async () => {
    render(shell());
    await ready();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "All places" }), { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Places list" })).toBeNull();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /^Netherlands/ }));
    expect(screen.queryByRole("complementary", { name: "Places list" })).toBeNull();
  });

  it("shows the no-location hint as a chip over the map that can be dismissed", async () => {
    render(shell());
    const hint = await screen.findByTestId("unplaced-hint");
    expect(hint).toHaveTextContent("2,914 photos have no location");
    fireEvent.click(within(hint).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("unplaced-hint")).toBeNull();
  });

  it("asks the server for the year's dates and the album it was given", async () => {
    search = { year: "2025", filter: "favorites", album: "a1" };
    render(shell());
    await waitFor(() => expect(api.fetchGeo).toHaveBeenCalled());
    expect(api.fetchGeo).toHaveBeenLastCalledWith("w1", [-10, 30, 10, 50], 5, { starred: true, album: "a1", from: "2025-01-01", to: "2026-01-01" }, expect.any(AbortSignal));
  });

  it("frames a clicked cluster and opens the sheet with all of its photos at once, even far out", async () => {
    render(shell());
    fireEvent.click(await screen.findByRole("button", { name: "Sintra, Portugal 312" }));
    expect(fitBox).toHaveBeenCalledWith(sintra.box);
    const sheet = await screen.findByRole("region", { name: "Sintra, Portugal, 312 photos" });
    expect(within(sheet).getByText("312 photos · 8–9 November 2026")).toBeInTheDocument();
    expect(api.fetchGeoList).toHaveBeenCalledWith("w1", sintra.box, {});
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("cell-sheet")).toBeNull();
  });

  it("opens the sheet of a place of the list and flies to it; Open in timeline scrolls to its newest photo", async () => {
    render(shell());
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /^Netherlands/ }));
    expect(fitBox).toHaveBeenCalledWith([4, 52, 5, 53]);
    const sheet = await screen.findByTestId("cell-sheet");
    expect(api.fetchGeoList).toHaveBeenCalledWith("w1", null, { place: "NL" });
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "Open in timeline" })).toBeEnabled());
    fireEvent.click(within(sheet).getByRole("button", { name: "Open in timeline" }));
    expect(push).toHaveBeenCalledWith("/drive/photos?filter=places&zoom=days");
  });

  it("takes the next click as the position of photos waiting for one, after a confirmation", async () => {
    api.setMediaLocation.mockResolvedValue({ updated: 2, place: "Lisbon, Portugal" });
    const onDone = vi.fn();
    useLocationStore.setState({ pin: { ids: ["a", "b"], onDone } });
    render(shell());
    await screen.findByTestId("pin-bar");
    expect(canvas?.picking).toBe(true);
    expect(screen.getByText("Click the map to place 2 photos")).toBeInTheDocument();
    act(() => canvas?.onPick(38.7223, -9.1393));
    expect(screen.getByText("Put 2 photos at 38.7223, -9.1393?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set location" }));
    await waitFor(() => expect(api.setMediaLocation).toHaveBeenCalledWith("w1", ["a", "b"], 38.7223, -9.1393));
    await waitFor(() => expect(useLocationStore.getState().pin).toBeNull());
    expect(onDone).toHaveBeenCalled();
  });

  it("can drop the pin request", async () => {
    useLocationStore.setState({ pin: { ids: ["a"], onDone: null } });
    render(shell());
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(useLocationStore.getState().pin).toBeNull();
    expect(api.setMediaLocation).not.toHaveBeenCalled();
  });

  it("draws nothing until the background setting is known, then OpenStreetMap by default or the outline", async () => {
    let resolve: (v: unknown) => void = () => undefined;
    api.fetchPhotosSettings.mockReturnValue(new Promise((r) => (resolve = r)));
    const { unmount } = render(shell());
    expect(screen.queryByTestId("map-stub")).toBeNull();
    resolve({ canManage: false, service: { enabled: false }, basemap: { mode: "osm" } });
    expect(await screen.findByTestId("map-stub")).toBeInTheDocument();
    expect(canvas?.background).toBe("osm");
    unmount();
    api.fetchPhotosSettings.mockResolvedValue({ canManage: false, service: { enabled: false }, basemap: { mode: "outline" } });
    render(shell());
    await waitFor(() => expect(canvas?.background).toBe("outline"));
  });

  it("comes back from Quick Look at the same view with the same sheet open, and shows only the map as the backdrop", async () => {
    const { usePhotosContextStore } = await import("@/stores/photosContextStore");
    usePhotosContextStore.getState().setMapRestore({ search: { filter: "favorites" }, center: [38.8, -9.4], zoom: 12, sheet: { title: "Sintra, Portugal", box: sintra.box as [number, number, number, number], region: sintra.box as [number, number, number, number], key: "9:60" } });
    const { unmount } = render(<MapPage backdrop />);
    await waitFor(() => expect(canvas?.initialView).toEqual({ center: [38.8, -9.4], zoom: 12 }));
    await waitFor(() => expect(api.fetchGeo).toHaveBeenCalled());
    expect(api.fetchGeo.mock.calls[0]?.[3]).toEqual({ starred: true });
    expect(screen.queryByTestId("cell-sheet")).toBeNull();
    expect(usePhotosContextStore.getState().mapRestore).not.toBeNull();
    unmount();
    render(shell());
    expect(await screen.findByTestId("cell-sheet")).toBeInTheDocument();
    expect(usePhotosContextStore.getState().mapRestore).toBeNull();
    expect(fitBox).not.toHaveBeenCalled();
  });

  it("filters to favorites or videos from the bar", async () => {
    render(shell());
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(await screen.findByText("Favorites"));
    expect(replace).toHaveBeenCalledWith("/drive/photos/map?filter=favorites");
  });
});
