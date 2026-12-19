/**
 * @file address.ts
 * @description Reads the kind and token of a public address.
 * Used by: ShareApp.
 */

/** The kind and token in an address like `/s/<token>` (a link), `/r/<token>` (a file request) or `/f/<token>` (a form). */
export function parseAddress(pathname: string): { kind: 's' | 'r' | 'f'; token: string } | null {
  const match = /^\/([srf])\/([A-Za-z0-9_-]{1,128})\/?$/.exec(pathname);
  const kind = match?.[1];
  return (kind === 's' || kind === 'r' || kind === 'f') && match?.[2] ? { kind, token: match[2] } : null;
}
