/**
 * @file yardSignIn.ts
 * @description Drift's binding of Frameer's "Continue with Yard" flow (`@frameer/auth`): the sign-in start is kept in sessionStorage under `drift-yard-signin`, and a start returns to the page it was called on (path and query).
 * Used by: LoginForm (start) and YardCallbackPage (callback).
 */
import { createYardSignIn } from '@frameer/auth';

export const yardFlow = createYardSignIn({ key: 'drift-yard-signin' });
export const { startYardSignIn } = yardFlow;
