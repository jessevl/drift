/**
 * @file suiteApi.ts
 * @description The suite routes the browser uses: the apps Yard installed next to Drift (`GET /api/suite/apps`, signed-in people only; an empty list when the server was not told about any), whether Yard manages this Drift (`/api/suite/info`), the signed-in person's role (`/api/suite/me`) and signing in with Yard's id token (`/api/suite/signin`).
 * Used by: the rail, the sign-in page, the callback page, Settings.
 */
import { pb } from './client';

export function fetchSuiteApps(): Promise<unknown> {
  return pb.send('/api/suite/apps', { method: 'GET' });
}

/** What the server says about Yard: managed or standalone, and Yard's address for the browser (`GET /api/suite/info`, public). */
export interface SuiteInfo {
  managed: boolean;
  yardUrl: string;
  clientId: string;
  /** True when the browser reached Drift on a public name; `yardUrl` is then Yard's public sign-in address. */
  public: boolean;
}

export const STANDALONE: SuiteInfo = { managed: false, yardUrl: '', clientId: 'drift', public: false };

export async function fetchSuiteInfo(): Promise<SuiteInfo> {
  const data: unknown = await pb.send('/api/suite/info', { method: 'GET' });
  if (typeof data !== 'object' || data === null || !('managed' in data) || data.managed !== true) return STANDALONE;
  const yardUrl = 'yardUrl' in data && typeof data.yardUrl === 'string' ? data.yardUrl : '';
  const clientId = 'clientId' in data && typeof data.clientId === 'string' ? data.clientId : 'drift';
  return yardUrl ? { managed: true, yardUrl, clientId, public: 'public' in data && data.public === true } : STANDALONE;
}

/** The signed-in person's Drift role and the household workspace, whose members follow Yard (`GET /api/suite/me`). */
export interface SuiteMe {
  owner: boolean;
  admin: boolean;
  household: string;
}

export async function fetchSuiteMe(): Promise<SuiteMe> {
  const data: unknown = await pb.send('/api/suite/me', { method: 'GET' });
  const d = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  return { owner: d.owner === true, admin: d.admin === true, household: typeof d.household === 'string' ? d.household : '' };
}

/** Posts Yard's id token and returns the session answer (`token` and `record`), as password sign-in does. */
export function postYardSignIn(idToken: string, nonce: string): Promise<unknown> {
  return pb.send('/api/suite/signin', { method: 'POST', body: { idToken, nonce } });
}
