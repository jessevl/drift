/**
 * @file linkToken.ts
 * @description Reads the one-time token from the link in an account e-mail (`?token=...`, or the last segment of the hash).
 * Used by: the verify-email and confirm-email-change routes.
 */

/** The token in the current URL, or null when there is none. */
export function readLinkToken(location: Pick<Location, 'search' | 'hash'> = window.location): string | null {
  const fromQuery = new URLSearchParams(location.search).get('token');
  if (fromQuery) return fromQuery;
  const last = location.hash.split('/').pop();
  return last && last !== location.hash && last.length > 0 ? last : null;
}
