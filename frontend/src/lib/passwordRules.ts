/**
 * @file passwordRules.ts
 * @description The password length rule of the server: 8 characters to 71 bytes (PocketBase's password field refuses more than 71 bytes).
 * Used by: features/auth (LoginForm, ClaimPage), features/settings (SignInSettings).
 */

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD_BYTES = 71;

/** The message for a password that breaks the rule, or null when it is fine. Length is measured like the server: characters below, UTF-8 bytes above. */
export function passwordProblem(password: string, subject = 'The password'): string | null {
  if ([...password].length < MIN_PASSWORD) return `${subject} needs at least ${MIN_PASSWORD} characters`;
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return `${subject} can be at most ${MAX_PASSWORD_BYTES} bytes (a character outside A-Z can take two or more)`;
  return null;
}
