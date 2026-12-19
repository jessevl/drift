/**
 * @file largeTitle.ts
 * @description The pure part of the phone large title: which paths get one (a folder and the Drive, which carry a count) and what it says. How far a scroll has collapsed it is Frameer's (`PhoneHeader`). Apart from the component so it is unit tested.
 * Used by: PhoneStageHeader.
 */
import { folderIdOfPath } from './views';

/**
 * The text of a title: a folder's name and how many items it holds, or the Drive's. Null where no large title belongs: a
 * section's landing (Pages, Tasks, Photos, Whiteboards, Bases) has none, because the bar already names it and a large
 * title with nothing under it only says the same word twice.
 */
export function largeTitleFor(pathname: string, name: string | undefined, count: number | undefined): { title: string; subtitle: string } | null {
  const isRoot = pathname === '/drive' || pathname === '/drive/';
  if (!isRoot && folderIdOfPath(pathname) === null) return null;
  if (!isRoot && name === undefined) return null;
  return { title: isRoot ? 'Drive' : (name ?? ''), subtitle: count === undefined ? '' : `${count} ${count === 1 ? 'item' : 'items'}` };
}
