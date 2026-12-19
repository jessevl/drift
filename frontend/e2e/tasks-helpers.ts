/**
 * @file tasks-helpers.ts
 * @description Helpers of the task end-to-end tests: the session, making task lists and tasks through the record API, reading tasks back, where a time sits on Today's timeline (as drawn, and while a task from the list is dragged onto it), a click on blank bar, and cleaning up what a test made (each spec has its own "E2E-x" prefix) so the shared demo workspace is left as it was found.
 * Based on planneer@a73f6b2:frontend/e2e/test-config.ts
 *
 * Used by: tasks.spec.ts, tasks-agenda.spec.ts, tasks-section-prefill.spec.ts, tasks-visual.spec.ts and the other task specs.
 */
import { expect, type Page } from "@playwright/test";
import { TIMEOUTS, openSignedIn } from "./test-config";

export interface TaskRow {
  id: string;
  title: string;
  list: string;
  completed: boolean;
  dueDate: string;
  tag: string;
  sectionId: string;
}

async function session(
  page: Page,
): Promise<{ token: string; workspace: string }> {
  return page.evaluate(() => {
    const auth = JSON.parse(localStorage.getItem("drift-auth") ?? "{}") as {
      token?: string;
    };
    const space = JSON.parse(
      localStorage.getItem("drift-workspace") ?? "{}",
    ) as { state?: { currentWorkspaceId?: string } };
    return {
      token: auth.token ?? "",
      workspace: space.state?.currentWorkspaceId ?? "",
    };
  });
}

export async function openApp(
  page: Page,
  path = "/tasks/today",
  options: { agenda?: boolean } = {},
): Promise<void> {
  // Today opens as the agenda; the specs about task rows read the list mode, so they start with it chosen (unless a spec asks for the agenda).
  if (!options.agenda) {
    await page.addInitScript(() => {
      const key = "drift-task-view-prefs";
      if (localStorage.getItem(key) === null)
        localStorage.setItem(
          key,
          JSON.stringify({
            state: { byFilter: { today: { mode: "list" } } },
            version: 1,
          }),
        );
    });
  }
  await openSignedIn(page, path);
  await expect(page.getByRole("main")).toBeVisible({
    timeout: TIMEOUTS.navigation,
  });
  // The lists and the Inbox are on the device once the sync boat says Synced; a task made before that has no list to go to.
  await synced(page);
  await expect(page.getByRole("treeitem", { name: /^Inbox/ })).toBeVisible();
  // The starter list is a task list on the device: the lists are loaded.
  await expect(
    page.getByRole("treeitem", { name: /^Getting started/ }),
  ).toBeVisible();
}

/** `YYYY-MM-DD` of today plus some days, in the browser's time zone. */
export function isoDay(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Makes a task list in the Tasks folder. */
export async function createList(
  page: Page,
  name: string,
  doc: unknown = { sections: [], viewSettings: {} },
): Promise<string> {
  const { token, workspace } = await session(page);
  const headers = { Authorization: token };
  const folder = await page.request.get("/api/collections/items/records", {
    headers,
    params: {
      filter: `workspace = '${workspace}' && system = 'tasks'`,
      fields: "id",
    },
  });
  const parent =
    ((await folder.json()) as { items: Array<{ id: string }> }).items[0]?.id ??
    "";
  const response = await page.request.post("/api/collections/items/records", {
    headers,
    data: { workspace, parent, name, type: "tasks", doc },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

export async function createTask(
  page: Page,
  data: Record<string, unknown>,
): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.post("/api/collections/tasks/records", {
    headers: { Authorization: token },
    data: { workspace, ...data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

export async function tasksNamed(
  page: Page,
  title: string,
): Promise<TaskRow[]> {
  const { token } = await session(page);
  const response = await page.request.get("/api/collections/tasks/records", {
    headers: { Authorization: token },
    params: {
      filter: `title ~ '${title}'`,
      perPage: 100,
      sort: "created",
      fields: "id,title,list,completed,dueDate,tag,sectionId",
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { items: TaskRow[] }).items;
}

/** The id of the Inbox task list of the open workspace. */
export async function inboxId(page: Page): Promise<string> {
  const { token, workspace } = await session(page);
  const response = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: token },
    params: { filter: `workspace = '${workspace}' && system = 'inbox'`, fields: "id" },
  });
  return ((await response.json()) as { items: Array<{ id: string }> }).items[0]?.id ?? "";
}

/** Every field of the tasks whose title contains `title`, oldest first. */
export async function taskRecords(
  page: Page,
  title: string,
): Promise<Array<Record<string, unknown> & { id: string; title: string; list: string }>> {
  const { token } = await session(page);
  const response = await page.request.get("/api/collections/tasks/records", {
    headers: { Authorization: token },
    params: { filter: `title ~ '${title}'`, perPage: 100, sort: "created" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { items: Array<Record<string, unknown> & { id: string; title: string; list: string }> }).items;
}

export async function itemNamed(
  page: Page,
  name: string,
): Promise<{ id: string; deleted: string } | undefined> {
  const { token } = await session(page);
  const response = await page.request.get("/api/collections/items/records", {
    headers: { Authorization: token },
    params: { filter: `name ~ '${name}'`, perPage: 5, fields: "id,deleted" },
  });
  return (
    (await response.json()) as { items: Array<{ id: string; deleted: string }> }
  ).items[0];
}

/**
 * Moves the starter tasks that are due from tomorrow to a week ahead out of the way (to `to`), so that the days of Upcoming are empty,
 * and returns how to put them back. E2E tasks stay where they are.
 */
export async function clearUpcomingDays(
  page: Page,
  to: string,
): Promise<() => Promise<void>> {
  const { token } = await session(page);
  const headers = { Authorization: token };
  const response = await page.request.get("/api/collections/tasks/records", {
    headers,
    params: {
      filter: `dueDate >= '${isoDay(1)}' && dueDate < '${isoDay(8)}' && title !~ 'E2E-' && completed = false`,
      perPage: 100,
      fields: "id,dueDate",
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const moved = ((await response.json()) as {
    items: Array<{ id: string; dueDate: string }>;
  }).items;
  for (const task of moved)
    await page.request.patch(`/api/collections/tasks/records/${task.id}`, {
      headers,
      data: { dueDate: to },
    });
  return async () => {
    for (const task of moved)
      await page.request.patch(`/api/collections/tasks/records/${task.id}`, {
        headers,
        data: { dueDate: task.dueDate },
      });
  };
}

/** Waits until every change has reached the server (the sync boat in the rail or the phone's tools pill says Synced). */
export async function synced(page: Page): Promise<void> {
  await expect(page.getByTestId("sync-dot").first()).toHaveAttribute("data-state", "synced", {
    timeout: 15_000,
  });
}

/** Deletes the tasks and lists whose names contain the prefix (each spec has its own, since specs run in parallel), and empties them from the trash. */
export async function cleanUp(page: Page, prefix: string): Promise<void> {
  const { token } = await session(page);
  const headers = { Authorization: token };
  for (const task of await tasksNamed(page, prefix))
    await page.request.delete(`/api/collections/tasks/records/${task.id}`, {
      headers,
    });
  const lists = await page.request.get("/api/collections/items/records", {
    headers,
    params: {
      filter: `name ~ '${prefix}' && type = 'tasks' && deleted = ''`,
      perPage: 100,
      fields: "id",
    },
  });
  for (const list of ((await lists.json()) as { items: Array<{ id: string }> })
    .items)
    await page.request.delete(`/api/items/${list.id}`, { headers });
  const trashed = await page.request.get("/api/collections/items/records", {
    headers,
    params: {
      filter: `name ~ '${prefix}' && deleted != '' && deletedRoot = id`,
      perPage: 100,
      fields: "id",
    },
  });
  for (const list of (
    (await trashed.json()) as { items: Array<{ id: string }> }
  ).items)
    await page.request.delete(`/api/trash/${list.id}`, { headers });
}

/**
 * The y position (from the top of Today's timeline, `agenda-grid`) of a time of day, in minutes after midnight, on the rail as it
 * is drawn at rest and while one of its own blocks is moved. The rail only shows the day's own hours and folds empty ones into
 * short bands, so the position is read from what it draws: the hour lines and the "free" bands, with the 64 px hour in between
 * and past them. A task dragged in from the list opens the rail to the whole day instead: use `fullDayY` for that.
 */
export async function timelineY(page: Page, minutes: number): Promise<number> {
  return page.getByTestId("agenda-grid").evaluate((grid, at) => {
    const points: Array<[number, number]> = [];
    const clock = (text: string) => {
      const [h, m] = text.split(":").map(Number);
      return (h ?? 0) * 60 + (m ?? 0);
    };
    for (const li of grid.querySelectorAll<HTMLElement>(":scope > li")) {
      const top = parseFloat(li.style.top);
      if (Number.isNaN(top)) continue;
      if (li.dataset.testid === "agenda-fold") {
        const [from, to] = (li.textContent ?? "").match(/\d{2}:\d{2}/g) ?? [];
        if (from && to) points.push([clock(from), top - 2], [clock(to), top - 2 + li.getBoundingClientRect().height + 4]);
      } else if (!li.dataset.testid) {
        const label = /^\d{2}:\d{2}$/.exec(li.textContent?.trim() ?? "");
        if (label) points.push([clock(label[0]), top]);
      }
    }
    points.sort((a, b) => a[0] - b[0]);
    const first = points[0];
    if (!first) throw new Error("the timeline draws no hours");
    let [m0, y0] = first;
    for (const [m, y] of points) {
      if (m >= at) return m === m0 ? y : y0 + ((at - m0) / (m - m0)) * (y - y0);
      [m0, y0] = [m, y];
    }
    return y0 + ((at - m0) * 64) / 60;
  }, minutes);
}

/**
 * The y position of a time of day on the rail while a task from the list is dragged onto it: the rail then opens to the whole
 * working day, unfolded, at 64 px an hour from `startHour` (08:00 unless a task or now is earlier).
 */
export function fullDayY(minutes: number, startHour = 8): number {
  return ((minutes - startHour * 60) * 64) / 60;
}

/** A click on blank space in the docked bar, left of the view's tools and its Find field, as a person clicks away from a field or a toast. */
export async function clickBlankBar(page: Page): Promise<void> {
  const bar = page.locator("[data-docked-bar]");
  let left = Infinity;
  let middle = 0;
  for (const name of ["View as", "Arrange"]) {
    const box = await bar.getByRole("group", { name }).first().boundingBox();
    if (box && box.x < left) [left, middle] = [box.x, box.y + box.height / 2];
  }
  if (left === Infinity) throw new Error("the docked bar has no view tools");
  await page.mouse.click(left - 40, middle);
}
