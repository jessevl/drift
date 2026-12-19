/**
 * @file YardCallbackPage.tsx
 * @description `/suite/callback`: Frameer's `YardCallback` in Drift's signed-out frame. It clears the fragment, checks `state`, posts the token and lands where the person started. A failed sign-in says why in plain words and offers another try; nothing here is a dead end.
 * Used by: routes/suite.callback.tsx.
 */
import { YardCallback } from '@frameer/auth';
import { requestErrorMessage, useAuthStore } from '@/stores/authStore';
import { useSuiteInfo } from '@/stores/suiteStore';
import { DriftAuthShell } from './DriftAuthShell';
import { yardFlow } from './yardSignIn';

const signIn = (idToken: string, nonce: string) => useAuthStore.getState().loginWithYard(idToken, nonce);
const failure = (err: unknown) => requestErrorMessage(err, 'Sign-in with Yard failed');

export function YardCallbackPage() {
  const info = useSuiteInfo();
  return <YardCallback flow={yardFlow} signIn={signIn} yard={info} frame={DriftAuthShell} errorMessage={failure} />;
}
