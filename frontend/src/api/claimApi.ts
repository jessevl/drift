/**
 * @file claimApi.ts
 * @description The setup claim link Yard hands over (suite contract): look up who the link is for, and choose the first password, which signs the person in.
 * Used by: features/auth/ClaimPage.
 */
import { ClientResponseError } from 'pocketbase';
import { pb } from './client';

export interface ClaimInfo {
  name: string;
  email: string;
  householdName: string;
  /** True for the standalone owner link: nobody exists yet, so the person gives an e-mail address and a name too. */
  createOwner: boolean;
  /** True under Yard: nobody has a password there, so the link only opens Drift and asks for none. */
  managed: boolean;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** True for the server's one answer to a link that is unknown, used or expired. */
export function isClaimGone(error: unknown): boolean {
  return error instanceof ClientResponseError && error.status === 404;
}

/** Who the link is for. Rejects with a 404 (see isClaimGone) for a link that is unknown, used or expired. */
export async function getClaim(token: string): Promise<ClaimInfo> {
  const data = record(await pb.send(`/api/claim/${encodeURIComponent(token)}`, { method: 'GET' }));
  const person = record(data.person);
  return { name: String(person.name ?? ''), email: String(person.email ?? ''), householdName: String(record(data.household).name ?? ''), createOwner: data.createOwner === true, managed: data.managed === true };
}

/** Sets the first user's password (none under Yard) and stores the session the server answers with. */
export async function acceptClaim(token: string, password: string | undefined, owner?: { email: string; name: string }): Promise<void> {
  const data = record(await pb.send(`/api/claim/${encodeURIComponent(token)}/accept`, { method: 'POST', body: { ...(password ? { password } : {}), ...owner } }));
  if (typeof data.token !== 'string') throw new Error('The server did not sign you in.');
  pb.authStore.save(data.token, record(data.record) as never);
}
