/**
 * @file hygiene.setup.ts
 * @description Runs between the functional specs and the snapshot specs: removes whatever a spec left in the demo workspace's root and prints what it found, so the snapshots show the workspace as seeded.
 *
 * Every spec cleans up after itself, but one that fails halfway (or whose cleanup lost a race with the page it was
 * testing) leaves an item behind, and the snapshots of Drive, Home and the sidebar would then show it. The leftovers are
 * logged by name, so a spec that leaks is still easy to find.
 */
import { expect, test } from "@playwright/test";
import { openSignedIn } from "./test-config";
import { session } from "./page-helpers";

test("remove what the functional specs left in the demo workspace root", async ({ page }) => {
  await openSignedIn(page, "/drive");
  const { token, workspace } = await session(page);
  const headers = { Authorization: token };
  const response = await page.request.get("/api/collections/items/records", {
    headers,
    params: { filter: `workspace = '${workspace}' && parent = '' && deleted = '' && system = ''`, fields: "id,name", perPage: 200 },
  });
  expect(response.ok()).toBe(true);
  const strays = ((await response.json()) as { items: Array<{ id: string; name: string }> }).items;
  if (strays.length > 0) console.warn(`[hygiene] left in the workspace root: ${strays.map((item) => item.name).join(", ")}`);
  for (const item of strays) {
    await page.request.delete(`/api/items/${item.id}`, { headers });
    await page.request.delete(`/api/trash/${item.id}`, { headers });
  }

  // Today's journal page (the pages and Home specs open it and some leave it) puts the Journal folder, with a count, into the
  // Pages tree that the page snapshots draw. A fresh workspace has none, so the snapshots are taken without one however the run went.
  const journals = await page.request.get("/api/collections/items/records", {
    headers,
    params: { filter: `workspace = '${workspace}' && type = 'folder' && name = 'Journal' && deleted = ''`, fields: "id", perPage: 20 },
  });
  expect(journals.ok()).toBe(true);
  for (const folder of ((await journals.json()) as { items: Array<{ id: string }> }).items) {
    const entries = await page.request.get("/api/collections/items/records", {
      headers,
      params: { filter: `parent = '${folder.id}' && deleted = ''`, fields: "id", perPage: 200 },
    });
    for (const entry of ((await entries.json()) as { items: Array<{ id: string }> }).items) {
      await page.request.delete(`/api/items/${entry.id}`, { headers });
      await page.request.delete(`/api/trash/${entry.id}`, { headers });
    }
  }
});
