/**
 * @file linkRequest.ts
 * @description Reads and checks the address a phone opens in the browser to link itself: `/link-device?challenge=<c>&name=<n>&return=drift://link`. Anything that is not exactly what the phone app sends is refused, so the page can never send the browser anywhere else or make a grant a verifier cannot claim.
 * Used by: LinkDevicePage.
 */
import { LINK_RETURN, isChallenge } from '@/lib/deviceLink';

export type LinkRequest = { ok: true; challenge: string; name: string } | { ok: false; reason: string };

const MAX_NAME = 100;

export function readLinkRequest(search: string): LinkRequest {
  const params = new URLSearchParams(search);
  if (params.get('return') !== LINK_RETURN) {
    return { ok: false, reason: 'This link does not come from the Drift app.' };
  }
  const challenge = params.get('challenge') ?? '';
  if (!isChallenge(challenge)) {
    return { ok: false, reason: 'This link is incomplete. Start again from the Drift app on your phone.' };
  }
  // The name only labels the device in the list; a long or empty one is shortened or replaced, not refused.
  const name = (params.get('name') ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  return { ok: true, challenge, name: name || 'My phone' };
}
