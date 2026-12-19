/**
 * @file appPasswordsApi.ts
 * @description App passwords and linked devices: list (both kinds), create a WebDAV password (the secret comes back once), rename and revoke.
 * Based on docs/api/webdav.md and docs/api/devices.md
 *
 * Used by: the security settings.
 */
import { pb } from './client';

/** `dav` passwords open WebDAV only; a `device` is a linked phone, which may also open an API session. */
export type AppPasswordKind = 'dav' | 'device';

export interface AppPassword {
  id: string;
  name: string;
  kind: AppPasswordKind;
  /** Devices only: what the phone said it was ("Android 15", "Pixel 9"); empty otherwise. */
  platform: string;
  model: string;
  /** The link grant a device was claimed from; the "Add a phone" card waits for its own. */
  grantId: string;
  created: string;
  /** Empty until the password was used. */
  lastUsed: string;
}

export interface CreatedAppPassword {
  id: string;
  name: string;
  /** Shown to the person once; the server keeps only a hash. */
  password: string;
  /** The user name to pair with it (the account's email address). */
  username: string;
}

export function listAppPasswords(): Promise<AppPassword[]> {
  return pb.send<AppPassword[]>('/api/app-passwords', { method: 'GET' });
}

export function createAppPassword(name: string): Promise<CreatedAppPassword> {
  return pb.send<CreatedAppPassword>('/api/app-passwords', { method: 'POST', body: { name } });
}

export async function revokeAppPassword(id: string): Promise<void> {
  await pb.send(`/api/app-passwords/${id}`, { method: 'DELETE' });
}

export async function renameAppPassword(id: string, name: string): Promise<void> {
  await pb.send(`/api/app-passwords/${id}`, { method: 'PATCH', body: { name } });
}
