/**
 * @file navigate.ts
 * @description The one place the link page leaves the web app for the phone app (`drift://link...`). A module of its own so tests can see the exact address.
 * Used by: LinkDevicePage.
 */
export function leaveTo(url: string): void {
  window.location.assign(url);
}
