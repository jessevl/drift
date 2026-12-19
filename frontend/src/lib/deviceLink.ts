/**
 * @file deviceLink.ts
 * @description The pieces of the phone link that the "Add a phone" card and the /link-device page agree on: the one address the phone opens (`drift://link`), the link that carries a code, and what a challenge looks like.
 * Used by: features/settings/security (the QR code), features/devices (the hand-off page).
 *
 * The scheme is custom, so any app on a phone can claim to handle it: a link made for a browser hand-off therefore also
 * carries a challenge, and the code is useless without the verifier the real phone kept (docs/api/devices.md).
 */

/** The only address the hand-off page ever sends the browser back to. */
export const LINK_RETURN = 'drift://link';

/** The link a phone opens (or a QR code carries): the server's address, percent-encoded, and the one-time code. */
export function linkUrl(server: string, code: string): string {
  return `${LINK_RETURN}?server=${encodeURIComponent(server)}&code=${encodeURIComponent(code)}`;
}

/** What the phone is sent back with when the person says no. */
export const LINK_CANCELLED = `${LINK_RETURN}?error=cancelled`;

/** A challenge is the base64url SHA-256 of the phone's verifier: 43 characters, no padding. */
export function isChallenge(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}
