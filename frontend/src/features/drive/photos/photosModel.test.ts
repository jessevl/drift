/**
 * @file photosModel.test.ts
 * @description Tests the pure parts of the Photos timeline: justified rows (exact fit, last row, clamped and unknown aspect, a panorama, width changes, speed), the virtual rows per zoom, the scrubber geometry, keyboard movement, zoom helpers and the timeline window.
 * Used by: Vitest.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeItem } from "@/test-utils/items";
import {
  cycleZoom,
  parsePhotosSearch,
  photosHref,
  stepZoom,
} from "@/lib/photosZoom";
import { layoutRows } from "./justify";
import { gridRowsOf, moveFocus } from "./keyboardModel";
import {
  aspectOf,
  countLabel,
  dayLabel,
  shortDayLabel,
  formatDuration,
  MAX_ASPECT,
  MIN_ASPECT,
  UNKNOWN_ASPECT,
} from "./photoFacts";
import {
  buildRows,
  CARD_GAP,
  CARDS_INSET,
  cardColumns,
  DAY_GAP,
  DAY_HEADER_HEIGHT,
  periodEnd,
  rowIndexAtOffset,
  rowIndexForAnchor,
  rowOffsets,
  TILE_GAP,
} from "./rowsModel";
import {
  buildScrubber,
  MIN_YEAR_SHARE,
  monthAtPosition,
  positionOfMonth,
  stepMonth,
  stepYear,
} from "./scrubberModel";
import { appendOlder, prependNewer, windowCovers } from "./useTimeline";

const photo = (
  id: string,
  takenAt: string,
  size?: [number, number],
  mime = "image/jpeg",
) =>
  makeItem({
    id,
    type: "file",
    name: `${id}.jpg`,
    mime,
    takenAt,
    meta: size ? { width: size[0], height: size[1] } : null,
  });

describe("layoutRows", () => {
  const items = (aspects: number[]) => aspects.map((aspect) => ({ aspect }));
  const opts = { targetHeight: 100, gap: 4 };

  it("fills each full row exactly with whole pixels and keeps every aspect ratio", () => {
    const rows = layoutRows(
      items([1.5, 0.75, 1.33, 1.5, 0.66, 1.33, 1.78, 0.75, 1.5, 1.5, 1]),
      800,
      opts,
    );
    const full = rows.filter((r) => r.full);
    expect(full.length).toBeGreaterThan(0);
    for (const row of full) {
      expect(
        row.widths.reduce((a, b) => a + b, 0) +
          TILE_GAP * (row.widths.length - 1),
      ).toBe(800);
      row.items.forEach((item, i) =>
        expect(
          Math.abs((row.widths[i] ?? 0) / row.height - item.aspect),
        ).toBeLessThan(0.1),
      );
    }
  });

  it("leaves a short last row at the target height and stretches a nearly full one", () => {
    const short = layoutRows(
      items([1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5]),
      1000,
      opts,
    );
    const last = short[short.length - 1];
    expect(last?.full).toBe(false);
    expect(last?.height).toBe(100);
    const nearly = layoutRows(items([2, 2, 2, 2]), 1000, opts);
    expect(nearly[nearly.length - 1]?.full).toBe(true);
  });

  it("puts a photo wider than the row alone and handles a width change", () => {
    const rows = layoutRows(items([2.5]), 200, opts);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.widths[0]).toBe(200);
    const narrow = layoutRows(items([1.5, 1.5, 1.5, 1.5]), 300, opts);
    const wide = layoutRows(items([1.5, 1.5, 1.5, 1.5]), 1200, opts);
    expect(narrow.length).toBeGreaterThan(wide.length);
    expect(layoutRows(items([1.5]), 0, opts)).toEqual([]);
  });

  it("lays out 10,000 photos with a few reads of each (linear work, not milliseconds)", () => {
    const many = items(
      Array.from(
        { length: 10_000 },
        (_, i) => [1.5, 0.75, 1.33, 1][i % 4] ?? 1,
      ),
    );
    // Counting the reads of the photos instead of timing the run: a busy machine moves milliseconds, never the work done,
    // and a layout that went quadratic would read each photo thousands of times.
    let reads = 0;
    const counted = many.map((photo) => new Proxy(photo, { get: (target, key, receiver) => { reads += 1; return Reflect.get(target, key, receiver); } }));
    const rows = layoutRows(counted, 1000, opts);
    expect(rows.length).toBeGreaterThan(1000);
    expect(reads).toBeLessThan(counted.length * 8);
  });
});

describe("shortDayLabel", () => {
  it("names a day of this year with its weekday and an older one with its year", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(shortDayLabel("2026-10-12", "en-GB", now)).toMatch(/Mon.*12.*Oct/);
    expect(shortDayLabel("2024-10-12", "en-GB", now)).toMatch(/Sat.*12 Oct 2024/);
    // One format for every header: a strip's head and a full row's read alike.
    expect(shortDayLabel("2024-10-12", "en-GB", now)).toBe(dayLabel("2024-10-12", "en-GB", now));
    expect(shortDayLabel("undated")).toBe("Undated");
  });
});

describe("aspectOf", () => {
  it("clamps extremes, falls back for unknown sizes, and never changes once read", () => {
    expect(aspectOf(photo("wide", "", [10_000, 100]))).toBe(MAX_ASPECT);
    expect(aspectOf(photo("tall", "", [100, 10_000]))).toBe(MIN_ASPECT);
    expect(aspectOf(photo("plain", "", [300, 200]))).toBeCloseTo(1.5);
    const first = aspectOf(photo("late", ""));
    expect(first).toBe(UNKNOWN_ASPECT);
    expect(aspectOf(photo("late", "", [100, 400]))).toBe(UNKNOWN_ASPECT); // the size arrived later: no layout shift
  });
});

describe("labels", () => {
  it("formats days, counts and durations", () => {
    expect(dayLabel("2026-10-12", "en", new Date("2026-10-18T00:00:00Z"))).toBe(
      "Mon, Oct 12",
    );
    expect(countLabel(9, 1)).toBe("9 photos · 1 video");
    expect(countLabel(9, 0, true)).toBe("9+ photos");
    expect(formatDuration(42)).toBe("0:42");
    expect(formatDuration(3723)).toBe("1:02:03");
  });
});

describe("full rows (fillLast)", () => {
  const opts = { targetHeight: 100, gap: 4, fillLast: true };
  const items = (aspects: number[]) => aspects.map((aspect, id) => ({ aspect, id }));
  const spread = (row: { widths: number[] }) => row.widths.reduce((a, b) => a + b, 0) + 4 * (row.widths.length - 1);

  it("fills the width with every row, keeps the order and stays near the target height", () => {
    for (let count = 1; count <= 40; count++) {
      const photos = items(Array.from({ length: count }, (_, i) => [1.5, 0.75, 1.33, 0.66, 1.78, 1][(i * 7 + count) % 6] ?? 1));
      const rows = layoutRows(photos, 390, opts);
      expect(rows.flatMap((row) => row.items.map((item) => item.id))).toEqual(photos.map((photo) => photo.id));
      for (const row of rows) {
        expect(row.full).toBe(true);
        expect(spread(row)).toBe(390);
        expect(row.height).toBeLessThanOrEqual(170);
        expect(row.height).toBeGreaterThan(50);
      }
    }
  });

  it("caps a lone photo's height, so it is cropped rather than taller than the rest", () => {
    expect(layoutRows(items([0.66]), 390, opts)).toMatchObject([{ height: 170, widths: [390], full: true }]);
  });

  it("leaves a last row that already fits as it is", () => {
    const photos = items([1.5, 1.5, 1.5, 1.5, 1.5, 1.5]);
    expect(layoutRows(photos, 460, opts)).toEqual(layoutRows(photos, 460, { ...opts, fillLast: false }));
  });
});

describe("buildRows", () => {
  // A day of another year is labelled with its year and takes more room, so the rows depend on today.
  beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-01T12:00:00Z") }));
  afterAll(() => void vi.useRealTimers());

  const items = [
    photo("a", "2026-10-12 12:00:00.000Z", [150, 100]),
    photo("b", "2026-10-12 11:00:00.000Z", [150, 100]),
    photo("v", "2026-10-12 10:00:00.000Z", [150, 100], "video/mp4"),
    photo("c", "2026-09-01 10:00:00.000Z", [100, 150]),
  ];
  const months = [
    { month: "2026-10", count: 3, cover: null },
    { month: "2026-09", count: 1, cover: null },
    { month: "2025-03", count: 2, cover: null },
  ];
  const base = {
    width: 900,
    items,
    months,
    newestLoaded: true,
    oldestLoaded: true,
  };

  it("days: a header per UTC day with exact heights, counts of loaded photos", () => {
    const rows = buildRows({ ...base, zoom: "days" });
    const days = rows.filter((r) => r.kind === "day");
    expect(days.map((d) => d.kind === "day" && d.count)).toEqual([
      "2 photos · 1 video",
      "1 photo",
    ]);
    const { starts, total } = rowOffsets(rows);
    expect(total).toBe(rows.reduce((sum, r) => sum + r.height, 0));
    expect(starts[0]).toBe(0);
    expect(rowIndexAtOffset(starts, total - 1)).toBe(rows.length - 1);
  });

  it("days: a photo sits on its local capture day, not its UTC one", () => {
    // 00:30 in Lisbon (UTC+1) on the 13th is 23:30 UTC on the 12th.
    const lisbon = { ...photo("l", "2026-10-12 23:30:00.000Z", [150, 100]), takenLocal: "2026-10-13 00:30:00.000Z" };
    const rows = buildRows({ ...base, items: [lisbon, ...items], zoom: "days" });
    const days = rows.filter((r) => r.kind === "day");
    expect(days.map((d) => d.kind === "day" && d.at.slice(0, 10))).toEqual(["2026-10-13", "2026-10-12", "2026-09-01"]);
  });

  it("days: consecutive single-photo days share one row, each under its own header, at most the target height", () => {
    const singles = [
      photo("s1", "2026-10-20 10:00:00.000Z", [150, 100]),
      photo("s2", "2026-10-18 10:00:00.000Z", [150, 100]),
      photo("s3", "2026-10-15 10:00:00.000Z", [120, 150]),
    ];
    const rows = buildRows({ ...base, items: singles, zoom: "days" });
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (row?.kind !== "tiles") throw new Error("expected a tiles row");
    expect(row.heads?.map((h) => h.day)).toEqual(["2026-10-20", "2026-10-18", "2026-10-15"]);
    expect(row.heads?.map((h) => [h.start, h.end])).toEqual([[0, 1], [1, 2], [2, 3]]);
    expect(row.items.map((i) => i.id)).toEqual(["s1", "s2", "s3"]);
    expect(row.tileHeight).toBeLessThanOrEqual(168);
    expect(row.height).toBe(DAY_HEADER_HEIGHT + row.tileHeight + TILE_GAP);
    expect(row.widths.reduce((a, b) => a + b, 0) + 2 * DAY_GAP).toBeLessThanOrEqual(900);
    // Three days would otherwise take three headers and three rows.
    expect(row.height).toBeLessThan(3 * (DAY_HEADER_HEIGHT + 168 + TILE_GAP));
  });

  it("edge to edge: shared days fill the width too, and cards go two by two inside a margin", () => {
    const singles = [photo("s1", "2026-10-20 10:00:00.000Z", [100, 150]), photo("s2", "2026-10-18 10:00:00.000Z", [100, 150])];
    const [row] = buildRows({ ...base, items: singles, zoom: "days", width: 390, bleed: true });
    if (row?.kind !== "tiles") throw new Error("expected a tiles row");
    expect(row.heads).toHaveLength(2);
    expect(row.full).toBe(true);
    expect(row.widths.reduce((a, b) => a + b, 0) + DAY_GAP).toBe(390);
    const [cards] = buildRows({ ...base, zoom: "months", width: 390, bleed: true });
    if (cards?.kind !== "cards") throw new Error("expected a row of cards");
    expect(2 * cards.side + CARD_GAP + 2 * CARDS_INSET).toBe(390);
    expect(cards.cards.length).toBeLessThanOrEqual(2);
  });

  it("days: a packed day always has room for its whole date (the circle and \"Wed, Sep 30\" take 118 px)", () => {
    // Narrow photos at a narrow width: six singles that would fit one row only by squeezing every day under 118 px.
    const singles = ["20", "18", "15", "12", "10", "08"].map((d) => photo(`n${d}`, `2026-10-${d} 10:00:00.000Z`, [150, 100]));
    const rows = buildRows({ ...base, items: singles, zoom: "days", width: 560 });
    for (const row of rows) {
      if (row.kind !== "tiles" || !row.heads) continue;
      for (const head of row.heads) {
        const width = row.widths.slice(head.start, head.end).reduce((sum, w) => sum + w, 0) + (head.end - head.start - 1) * 4;
        expect(width).toBeGreaterThanOrEqual(118);
      }
    }
  });

  it("days: a day that fills its row is never packed, and days too narrow for a header stay apart", () => {
    const rows = buildRows({ ...base, zoom: "days", width: 300 });
    expect(rows.filter((r) => r.kind === "day")).toHaveLength(2);
    expect(rows.some((r) => r.kind === "tiles" && r.heads !== undefined)).toBe(false);
  });

  it("days: arrow keys cross from one shared day to the next", () => {
    const rows = buildRows({
      ...base,
      zoom: "days",
      items: [photo("s1", "2026-10-20 10:00:00.000Z", [150, 100]), photo("s2", "2026-10-18 10:00:00.000Z", [150, 100])],
    });
    const grid = gridRowsOf(rows);
    expect(grid).toHaveLength(1);
    expect(moveFocus(grid, "s1", "ArrowRight")).toBe("s2");
    const [a, b] = grid[0]?.centers ?? [];
    const row = rows[0];
    expect(row?.kind === "tiles" && (b ?? 0) - (a ?? 0) === (row.widths[0] ?? 0) / 2 + DAY_GAP + (row.widths[1] ?? 0) / 2).toBe(true);
  });

  it("days: the edge days of a partial window do not claim a total", () => {
    const rows = buildRows({ ...base, zoom: "days", oldestLoaded: false });
    const last = rows.filter((r) => r.kind === "day").at(-1);
    expect(last?.kind === "day" && last.count).toBe("1+ photos");
  });

  it("all: month dividers instead of day headers; months and years: cards", () => {
    expect(
      buildRows({ ...base, zoom: "all" }).filter((r) => r.kind === "divider"),
    ).toHaveLength(2);
    const months2 = buildRows({ ...base, zoom: "months" });
    expect(months2.every((r) => r.kind === "cards")).toBe(true);
    const years = buildRows({ ...base, zoom: "years" });
    const cards = years.flatMap((r) => (r.kind === "cards" ? r.cards : []));
    expect(cards.map((c) => [c.period, c.count])).toEqual([
      ["2026", 4],
      ["2025", 2],
    ]);
    // A phone's default is 4 columns, so the five size steps can be 5, 4, 3, 2 and 1 columns.
    expect(cardColumns(320)).toBe(4);
    expect(cardColumns(2000)).toBe(6);
  });

  it("scales tile rows and card columns with the photo size", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      photo(`p${i}`, `2026-10-12 12:${String(i).padStart(2, "0")}:00.000Z`, [150, 100]),
    );
    const heights = ([0, 1, 4] as const).map((size) => {
      const row = buildRows({ ...base, items: many, zoom: "days", size }).find((r) => r.kind === "tiles");
      return row?.kind === "tiles" ? row.tileHeight : 0;
    });
    expect(heights[0]).toBeLessThan(heights[1] ?? 0);
    expect(heights[2]).toBeGreaterThan((heights[1] ?? 0) * 2);
    const small = buildRows({ ...base, items: many, zoom: "all", size: 0 }).find((r) => r.kind === "tiles");
    const large = buildRows({ ...base, items: many, zoom: "all", size: 4, maxTileHeight: 200 }).find((r) => r.kind === "tiles");
    expect(small?.kind === "tiles" && small.tileHeight).toBeLessThan(120);
    expect(large?.kind === "tiles" && large.tileHeight).toBeLessThanOrEqual(260);
    const side = (size: 0 | 4) => {
      const r = buildRows({ ...base, zoom: "months", size, width: 1400 })[0];
      return r?.kind === "cards" ? r.side : 0;
    };
    expect(side(4)).toBeGreaterThan(side(0));
    expect(cardColumns(360, 4)).toBe(1);
  });

  it("keeps the anchor across zoom levels", () => {
    const days = buildRows({ ...base, zoom: "days" });
    const monthRows = buildRows({ ...base, zoom: "months" });
    const row = days[rowIndexForAnchor(days, "2026-09-01 10:00:00.000Z")];
    expect(row?.kind === "tiles" && row.items.map((i) => i.id)).toEqual(["c"]);
    expect(rowIndexForAnchor(monthRows, periodEnd("2026-10"))).toBe(0);
    expect(rowIndexForAnchor(days, "2030-01-01 00:00:00.000Z")).toBe(0);
  });
});

describe("scrubber model", () => {
  const summary = [
    { month: "2026-10", count: 600 },
    { month: "2026-09", count: 300 },
    { month: "2025-03", count: 99 },
    { month: "2019-01", count: 1 },
  ];
  const model = buildScrubber(summary);

  it("weights years by volume with a minimum, adding up to one", () => {
    expect(model.years.map((y) => y.year)).toEqual(["2026", "2025", "2019"]);
    expect(model.years.reduce((sum, y) => sum + y.weight, 0)).toBeCloseTo(1);
    const small = model.years.find((y) => y.year === "2019");
    expect(small?.weight ?? 0).toBeGreaterThanOrEqual(MIN_YEAR_SHARE - 1e-9);
    expect(model.years[0]?.weight ?? 0).toBeGreaterThan(
      model.years[1]?.weight ?? 1,
    );
  });

  it("a press on a year's label lands in that year, not on the newer year's last month", () => {
    for (const year of model.years)
      expect(monthAtPosition(model, year.start + 0.001)?.slice(0, 4)).toBe(
        year.year,
      );
  });

  it("maps positions to months and back", () => {
    for (const m of model.months)
      expect(monthAtPosition(model, m.position)).toBe(m.month);
    expect(monthAtPosition(model, -1)).toBe("2026-10");
    expect(monthAtPosition(model, 2)).toBe("2019-01");
    expect(positionOfMonth(model, "2025-07")).toBe(
      positionOfMonth(model, "2025-03"),
    );
    expect(buildScrubber([]).months).toEqual([]);
  });

  it("steps by month and by year, stopping at the ends", () => {
    expect(stepMonth(model, "2026-10", 1)).toBe("2026-09");
    expect(stepMonth(model, "2019-01", 1)).toBe("2019-01");
    expect(stepYear(model, "2026-09", 1)).toBe("2025-03");
    expect(stepYear(model, "2026-09", -1)).toBe("2026-10");
  });
});

describe("keyboard model", () => {
  const rows = buildRows({
    zoom: "days",
    width: 600,
    months: [],
    newestLoaded: true,
    oldestLoaded: true,
    items: Array.from({ length: 12 }, (_, i) =>
      photo(
        `p${i}`,
        `2026-10-12 ${String(20 - i).padStart(2, "0")}:00:00.000Z`,
        [150, 100],
      ),
    ),
  });
  const grid = gridRowsOf(rows);

  it("moves by tile, across row ends, and by row", () => {
    const first = grid[0]?.ids ?? [];
    expect(moveFocus(grid, first[0] ?? "", "ArrowRight")).toBe(first[1]);
    expect(moveFocus(grid, first.at(-1) ?? "", "ArrowRight")).toBe(
      grid[1]?.ids[0],
    );
    expect(moveFocus(grid, first[0] ?? "", "ArrowLeft")).toBeNull();
    expect(moveFocus(grid, first[0] ?? "", "ArrowDown")).toBe(grid[1]?.ids[0]);
    expect(moveFocus(grid, grid[1]?.ids[0] ?? "", "ArrowUp")).toBe(first[0]);
    expect(moveFocus(grid, first[1] ?? "", "Home")).toBe(first[0]);
    expect(moveFocus(grid, first[0] ?? "", "End", true)).toBe(
      grid.at(-1)?.ids.at(-1),
    );
    expect(moveFocus(grid, first[0] ?? "", "x")).toBeNull();
  });
});

describe("zoom helpers", () => {
  it("steps, cycles and reads the link", () => {
    expect(stepZoom("days", "in")).toBe("all");
    expect(stepZoom("all", "in")).toBe("all");
    expect(stepZoom("years", "out")).toBe("years");
    expect(cycleZoom("all")).toBe("years");
    expect(parsePhotosSearch({ filter: "favorites", zoom: "months" })).toEqual({
      filter: "favorites",
      zoom: "months",
    });
    expect(parsePhotosSearch({ filter: "bogus", zoom: 3 })).toEqual({});
    expect(photosHref("favorites", "days")).toBe(
      "/drive/photos?filter=favorites&zoom=days",
    );
    expect(photosHref("all")).toBe("/drive/photos");
    expect(parsePhotosSearch({ filter: "nolocation" })).toEqual({ filter: "nolocation" });
    expect(photosHref("nolocation")).toBe("/drive/photos?filter=nolocation");
  });
});

describe("timeline window", () => {
  it("appends older and prepends newer pages without duplicates", () => {
    const a = photo("a", "2026-10-02 00:00:00.000Z");
    const b = photo("b", "2026-10-01 00:00:00.000Z");
    const c = photo("c", "2026-09-01 00:00:00.000Z");
    const start = { items: [b], olderCursor: "o", newerCursor: "n" };
    expect(
      appendOlder(start, { items: [b, c], nextCursor: null }).items.map(
        (i) => i.id,
      ),
    ).toEqual(["b", "c"]);
    const up = prependNewer(start, { items: [a, b], prevCursor: null });
    expect(up.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(up.newerCursor).toBeNull();
  });

  it("knows whether a time is inside the window or past its real end", () => {
    const items = [
      photo("a", "2026-10-02 00:00:00.000Z"),
      photo("b", "2026-09-01 00:00:00.000Z"),
    ];
    expect(windowCovers(items, "2026-09-15", false, false)).toBe(true);
    expect(windowCovers(items, "2027-01-01", false, false)).toBe(false);
    expect(windowCovers(items, "2027-01-01", true, false)).toBe(true);
    expect(windowCovers(items, "2020-01-01", false, true)).toBe(true);
    expect(windowCovers([], "2020-01-01", true, true)).toBe(false);
  });
});
