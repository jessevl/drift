/**
 * @file userPrefsApi.ts
 * @description Reads and writes keys of the signed-in user's `users.preferences` (a JSON field the user may update on their own record): `smart` (where each smart folder shows for them and which built-ins they hid) and, one key at a time, other per-person choices such as the notices they dismissed. Other keys of the field are left as they are.
 * Used by: the smart preferences store, the dismissed notices store.
 */
import { getCurrentUserId, pb } from './client';

export interface SmartPrefsJson {
  overrides?: Record<string, Record<string, boolean>>;
  hiddenBuiltins?: Record<string, true>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function currentPreferences(userId: string): Promise<Record<string, unknown>> {
  const record = await pb.collection('users').getOne(userId, { fields: 'id,preferences' });
  return isRecord(record.preferences) ? record.preferences : {};
}

/** One key of `users.preferences`, or null when it is not set (or nobody is signed in). */
export async function fetchUserPref(key: string): Promise<unknown> {
  const userId = getCurrentUserId();
  if (!userId) return null;
  return (await currentPreferences(userId))[key] ?? null;
}

/** Saves one key of `users.preferences`, keeping the others. */
export async function saveUserPref(key: string, value: unknown): Promise<void> {
  const userId = getCurrentUserId();
  if (!userId) return;
  const current = await currentPreferences(userId);
  await pb.collection('users').update(userId, { preferences: { ...current, [key]: value } });
}

/** The saved smart folder preferences, or null when there are none (or nobody is signed in). */
export async function fetchSmartPrefs(): Promise<SmartPrefsJson | null> {
  const userId = getCurrentUserId();
  if (!userId) return null;
  const smart = (await currentPreferences(userId)).smart;
  return isRecord(smart) ? (smart as SmartPrefsJson) : null;
}

/** Saves the smart folder preferences under `users.preferences.smart`, keeping the other keys. */
export async function saveSmartPrefs(prefs: SmartPrefsJson): Promise<void> {
  const userId = getCurrentUserId();
  if (!userId) return;
  const current = await currentPreferences(userId);
  await pb.collection('users').update(userId, { preferences: { ...current, smart: prefs } });
}
