/**
 * @file PhotosPhoneBar.test.tsx
 * @description Tests the phone's line under the bar in Photos: the count at the top, the day and place in view with the jump to a month, and the View sheet (grouping, photo size, filter), whose button names the filter that is on.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PhotosPhoneBar } from "./PhotosPhoneBar";

const setup = (props: Partial<React.ComponentProps<typeof PhotosPhoneBar>> = {}) => {
  const calls = { onJumpMonth: vi.fn(), onZoom: vi.fn(), onSize: vi.fn(), onFilter: vi.fn() };
  render(<PhotosPhoneBar now={null} count="506 photos · 3 videos" months={[{ month: "2024-02", count: 12, cover: null }]} zoom="days" size={2} filter="all" {...calls} {...props} />);
  return calls;
};

describe("PhotosPhoneBar", () => {
  it("says the count at the top, and the day and its place once the timeline scrolls", () => {
    setup();
    expect(screen.getByTestId("photos-count")).toHaveTextContent("506 photos · 3 videos");
    setup({ now: { label: "Wed, Feb 21", place: "Telfs" } });
    expect(screen.getByRole("button", { name: /Wed, Feb 21 Telfs/ })).toBeInTheDocument();
  });

  it("jumps to a month from the day", () => {
    const { onJumpMonth } = setup({ now: { label: "Wed, Feb 21", place: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Wed, Feb 21" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Jump to month" })).getByRole("button"));
    expect(onJumpMonth).toHaveBeenCalledWith("2024-02");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers no photo size for the cards of Months", () => {
    setup({ zoom: "months" });
    fireEvent.click(screen.getByRole("button", { name: "View options: Months" }));
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("holds grouping, size and filter in one sheet that stays open until Done", () => {
    const { onZoom, onSize, onFilter } = setup();
    fireEvent.click(screen.getByRole("button", { name: "View options: Days" }));
    const sheet = within(screen.getByRole("dialog", { name: "View options" }));
    expect(sheet.getByRole("radio", { name: "Days" })).toBeChecked();
    fireEvent.click(sheet.getByRole("radio", { name: "Months" }));
    expect(onZoom).toHaveBeenCalledWith("months");
    fireEvent.change(sheet.getByRole("slider", { name: "Photo size" }), { target: { value: "4" } });
    expect(onSize).toHaveBeenCalledWith(4);
    fireEvent.click(sheet.getByRole("button", { name: "Favorites" }));
    expect(onFilter).toHaveBeenCalledWith("favorites");
    fireEvent.click(sheet.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the filter that is on", () => {
    setup({ filter: "videos" });
    expect(screen.getByRole("button", { name: "View options: Videos" })).toHaveTextContent("Videos");
  });
});
