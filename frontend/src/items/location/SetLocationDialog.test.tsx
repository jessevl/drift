/**
 * @file SetLocationDialog.test.tsx
 * @description The Set location dialog: a city search that writes the position of the photos, Escape to close, and "Choose on the map" handing the photos to the map.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = { setMediaLocation: vi.fn(), searchCities: vi.fn() };
vi.mock("@/api/mapApi", () => ({ setMediaLocation: (...a: unknown[]) => api.setMediaLocation(...a) }));
vi.mock("@/api/placesApi", () => ({ searchCities: (...a: unknown[]) => api.searchCities(...a) }));
const toast = { toastSuccess: vi.fn(), toastError: vi.fn() };
vi.mock("@frameer/components", () => toast);
const push = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ history: { push } }) }));

const { SetLocationDialog } = await import("./SetLocationDialog");
const { useLocationStore } = await import("@/stores/locationStore");
const { useWorkspaceStore } = await import("@/stores/workspaceStore");

const lisbon = { city: "Lisbon", country: "Portugal", countryCode: "PT", lat: 38.7223, lon: -9.1393, population: 500000 };

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaceStore.setState({ currentWorkspaceId: "w1" });
  useLocationStore.setState({ request: null, pin: null });
  api.searchCities.mockResolvedValue([lisbon]);
});

describe("SetLocationDialog", () => {
  it("renders nothing until photos ask", () => {
    render(<SetLocationDialog />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sets the position of the photos to the chosen city and tells the view", async () => {
    api.setMediaLocation.mockResolvedValue({ updated: 2, place: "Lisbon, Portugal" });
    const onDone = vi.fn();
    render(<SetLocationDialog />);
    useLocationStore.getState().ask(["a", "b"], onDone);
    expect(await screen.findByRole("dialog", { name: "Set location" })).toBeInTheDocument();
    expect(screen.getByText("Set location for 2 photos")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search a city"), { target: { value: "lis" } });
    fireEvent.click(await screen.findByRole("button", { name: /Lisbon/ }));
    await waitFor(() => expect(api.setMediaLocation).toHaveBeenCalledWith("w1", ["a", "b"], 38.7223, -9.1393));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(toast.toastSuccess).toHaveBeenCalledWith("Location set for 2 photos · Lisbon, Portugal");
    expect(useLocationStore.getState().request).toBeNull();
  });

  it("keeps the dialog open and says so when the server refuses", async () => {
    api.setMediaLocation.mockRejectedValue(new Error("Only photos and videos have a location"));
    render(<SetLocationDialog />);
    useLocationStore.getState().ask(["a"]);
    fireEvent.change(await screen.findByLabelText("Search a city"), { target: { value: "lis" } });
    fireEvent.click(await screen.findByRole("button", { name: /Lisbon/ }));
    await waitFor(() => expect(toast.toastError).toHaveBeenCalledWith("Only photos and videos have a location"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("hands the photos to the map for a pin, and closes on Escape", async () => {
    render(<SetLocationDialog />);
    useLocationStore.getState().ask(["a"]);
    fireEvent.click(await screen.findByRole("button", { name: "Choose on the map…" }));
    expect(useLocationStore.getState().pin?.ids).toEqual(["a"]);
    expect(useLocationStore.getState().request).toBeNull();
    expect(push).toHaveBeenCalledWith("/drive/photos/map");

    useLocationStore.getState().ask(["b"]);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
