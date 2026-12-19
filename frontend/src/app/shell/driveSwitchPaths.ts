/**
 * @file driveSwitchPaths.ts
 * @description Where the phone's Files | Photos switch shows (the Drive root, a folder and its lists, the Photos timeline, Albums and Map) and the Drive place Files returns to.
 * Used by: DriveSwitch, AppShell.
 */

/** The Drive place last shown, so Files comes back to it after a visit to Photos. */
let lastDrivePath = '/';

export const rememberDrivePlace = (pathname: string): void => {
  lastDrivePath = pathname;
};
export const lastDrivePlace = (): string => lastDrivePath;

/** Drive pages that carry the switch: the root, a folder and the lists beside it. A deeper Photos page (an album, a memory, a person, duplicates) has its own back and no switch. */
const FILES = /^\/(drive(\/(f\/[^/]+|recent|starred|shared|trash|smart|activity|duplicates|linked\/[^/]+))?)?$/;
const PHOTOS = /^\/drive\/photos(\/(albums|map))?$/;

/** Whether the path is one of the two places the switch lives in. */
export function showsDriveSwitch(pathname: string): boolean {
  return FILES.test(pathname) || PHOTOS.test(pathname);
}
