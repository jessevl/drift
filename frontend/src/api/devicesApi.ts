/**
 * @file devicesApi.ts
 * @description Linking a phone: `POST /api/devices/grants` makes a one-time code (valid five minutes) for the signed-in person, optionally bound to the challenge of a browser hand-off.
 * Based on docs/api/devices.md
 *
 * Used by: the "Add a phone" card in the security settings and the /link-device page.
 */
import { pb } from './client';

export interface DeviceGrant {
  /** Identifies the grant in the device list (`grantId`) once a phone has claimed it. */
  id: string;
  /** The one-time code. A credential: shown to its owner, never logged or stored. */
  code: string;
  /** When the code stops working (RFC 3339). */
  expires: string;
  /** The address the phone should call: DRIFT_PUBLIC_URL, else the address of this request. */
  server: string;
}

export function createDeviceGrant(input: { name?: string; challenge?: string }): Promise<DeviceGrant> {
  return pb.send<DeviceGrant>('/api/devices/grants', { method: 'POST', body: input });
}
