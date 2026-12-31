/**
 * @file usePhotosTools.test.tsx
 * @description Tests which Photos tools reach the shell: the size, grouping and filter controls on a desktop; on a phone, whose View sheet has those, the places of Photos, Select photos and the album actions.
 * Used by: Vitest.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StageToolsProvider, useRegisteredStageTools } from "@frameer/shell/stageTools";
import type { MediaFilter } from "@/api/mediaApi";
import { usePhotosTools } from "./usePhotosTools";

function Registered() {
  return <ul>{useRegisteredStageTools().map((tool) => <li key={tool.id}>{tool.label}</li>)}</ul>;
}
function Photos({ phone, filter }: { phone: boolean; filter: MediaFilter }) {
  const none = vi.fn();
  return usePhotosTools({ zoom: "days", onZoom: none, size: 2, onSize: none, filter, onFilter: none, selecting: false, onToggleSelect: none, onSearch: none, searching: false, enabled: true, phone, onGo: none });
}
const labels = (phone: boolean, filter: MediaFilter = "all") => {
  const { unmount } = render(
    <StageToolsProvider>
      <Photos phone={phone} filter={filter} />
      <Registered />
    </StageToolsProvider>,
  );
  const found = screen.getAllByRole("listitem").map((item) => item.textContent);
  unmount();
  return found;
};

describe("usePhotosTools", () => {
  it("registers the view controls on a desktop", () => {
    expect(labels(false)).toEqual(["Photo size", "Group", "Filter", "Search", "Select", "More"]);
  });

  it("registers the places of Photos on a phone, and the smart album only while a filter can make one", () => {
    expect(labels(true)).toEqual(["Albums", "Places", "Memories", "Select photos", "New album"]);
    expect(labels(true, "videos")).toContain("Save as smart album");
  });
});
