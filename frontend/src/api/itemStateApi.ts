/**
 * @file itemStateApi.ts
 * @description The signed-in user's own state per item (`user_item_state`): starred. Reads go through the record API, writes through `POST /api/items/{id}/state`, which also records `lastOpened`.
 *
 * Per-user rows are kept off `items`, so starring never triggers realtime events for other people.
 * Used by: the item state store.
 */
import { postItemState } from './homeApi';
import { pb, safeFilter } from './client';

export interface ItemStateRow {
  item: string;
  starred: boolean;
}

function toRow(record: Record<string, unknown>): ItemStateRow {
  return { item: String(record.item), starred: record.starred === true };
}

/** The user's rows in a workspace that star something. */
export async function fetchItemStates(workspace: string): Promise<ItemStateRow[]> {
  const records = await pb.collection('user_item_state').getFullList({
    batch: 200,
    filter: `${safeFilter('item.workspace = {:workspace}', { workspace })} && starred = true`,
    fields: 'item,starred',
  });
  return records.map(toRow);
}

/** Sets a flag of an item and returns the state the server now holds. */
export async function saveItemState(item: string, patch: { starred?: boolean }): Promise<ItemStateRow> {
  return toRow({ ...(await postItemState(item, patch)) });
}

/** Tells the server the user opened an item (feeds Recent and "Jump back in"). */
export async function saveOpened(item: string): Promise<void> {
  await postItemState(item, { opened: true });
}
