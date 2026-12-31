/**
 * @file driveSwitchPaths.ts
 * @description Where the phone bar's title is the Files | Photos switch, and which side a path is on. Only the top level carries it: Home, the Drive's root and the Photos timeline. A folder, a list (Recent, Starred) and a deeper Photos page (Albums, Places) show a back chevron and their own name instead.
 * Used by: DriveSwitch, PhoneStageHeader.
 */

export type DriveSide = 'files' | 'photos';

/** The side a path is on; null on Home, which is above both, and wherever the switch does not show. */
export function driveSideOf(pathname: string): DriveSide | null {
  if (/^\/drive\/?$/.test(pathname)) return 'files';
  return /^\/drive\/photos\/?$/.test(pathname) ? 'photos' : null;
}

export function showsDriveSwitch(pathname: string): boolean {
  return pathname === '/' || driveSideOf(pathname) !== null;
}
