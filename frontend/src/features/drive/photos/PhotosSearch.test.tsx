/**
 * @file PhotosSearch.test.tsx
 * @description Photos' search field: Ctrl/⌘+F opens it with focus, typing moves the link (`?q=`) after a short pause, the count is named, and Esc or the cross closes it and clears the words; the By picture switch and a person chip change the link as the palette's Photos scope does.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = { history: { replace: vi.fn() } };
vi.mock("@tanstack/react-router", () => ({ useRouter: () => router }));
vi.mock("@/api/facesApi", () => ({ fetchPerson: () => Promise.resolve({ person: { id: "p1", name: "Anna" }, oftenWith: [] }) }));
const { useWorkspaceStore } = await import("@/stores/workspaceStore");
useWorkspaceStore.setState({ currentWorkspaceId: "w" });
const { PhotosSearch } = await import("./PhotosSearch");
const { usePhotosSearch } = await import("./usePhotosSearch");

function Harness({ query, found, person = null, byPicture = true, picturesOn = false }: { query: string; found: number | null; person?: string | null; byPicture?: boolean; picturesOn?: boolean }) {
  const photoQuery = { text: query, show: "all" as const, person, byPicture };
  const search = usePhotosSearch(photoQuery, "days", true);
  return <PhotosSearch search={search} query={photoQuery} picturesOn={picturesOn} found={found} busy={false} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  router.history.replace.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("Photos search", () => {
  it("is closed until Ctrl+F, then focuses the field", () => {
    render(<Harness query="" found={null} />);
    expect(screen.queryByRole("search")).toBeNull();
    fireEvent.keyDown(document, { key: "f", ctrlKey: true });
    expect(screen.getByRole("search")).toBeInTheDocument();
    expect(screen.getByLabelText("Search photos")).toHaveFocus();
  });

  it("opens by itself when the link carries words, and names how many were found", () => {
    render(<Harness query="portugal" found={119} />);
    expect(screen.getByLabelText("Search photos")).toHaveValue("portugal");
    expect(screen.getByTestId("photos-search-count")).toHaveTextContent("119");
  });

  it("moves the link 200 ms after the last key, not on every letter", () => {
    render(<Harness query="" found={null} />);
    fireEvent.keyDown(document, { key: "f", metaKey: true });
    const field = screen.getByLabelText("Search photos");
    fireEvent.change(field, { target: { value: "por" } });
    fireEvent.change(field, { target: { value: "portugal" } });
    expect(router.history.replace).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(250));
    expect(router.history.replace).toHaveBeenCalledTimes(1);
    expect(router.history.replace).toHaveBeenCalledWith("/drive/photos?zoom=days&q=portugal");
  });

  it("Esc leaves the search and clears the words from the link", () => {
    render(<Harness query="portugal" found={3} />);
    fireEvent.keyDown(screen.getByLabelText("Search photos"), { key: "Escape" });
    expect(router.history.replace).toHaveBeenCalledWith("/drive/photos?zoom=days");
  });

  it("has the palette's By picture switch: off writes pic=0 into the link, keeping the words", () => {
    render(<Harness query="dog" found={4} picturesOn />);
    const toggle = screen.getByRole("button", { name: "By picture" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(router.history.replace).toHaveBeenCalledWith("/drive/photos?zoom=days&q=dog&pic=0");
  });

  it("has no By picture switch without Compass", () => {
    render(<Harness query="dog" found={4} />);
    expect(screen.queryByRole("button", { name: "By picture" })).toBeNull();
  });

  it("shows a person from the link as a chip that can be removed, and closing drops them", async () => {
    vi.useRealTimers();
    render(<Harness query="" found={2} person="p1" byPicture={false} />);
    expect(await screen.findByTestId("photos-search-person")).toHaveTextContent("Anna");
    fireEvent.click(screen.getByRole("button", { name: "Remove Anna" }));
    expect(router.history.replace).toHaveBeenLastCalledWith("/drive/photos?zoom=days");
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(router.history.replace).toHaveBeenLastCalledWith("/drive/photos?zoom=days");
  });

  it("says None when nothing matches", () => {
    render(<Harness query="zzz" found={0} />);
    expect(screen.getByTestId("photos-search-count")).toHaveTextContent("None");
  });
});
