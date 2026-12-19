/**
 * @file mediaError.ts
 * @description Puts a failed media element's error into words, so "Can't play" says whether it was the format, a decoder that gave up or the network.
 * Used by: MediaViewer.
 */
const MEDIA_ERRORS: Record<number, string> = { 1: 'Aborted', 2: 'Network error', 3: 'Decode error', 4: 'Format not supported' };

/** What the browser said about a failed media element ("Decode error: PIPELINE_ERROR_DECODE…"), or '' when it said nothing. */
export function mediaErrorReason(error: MediaError | null): string {
  if (!error) return '';
  const kind = MEDIA_ERRORS[error.code] ?? `Error ${error.code}`;
  return error.message ? `${kind}: ${error.message}` : kind;
}
