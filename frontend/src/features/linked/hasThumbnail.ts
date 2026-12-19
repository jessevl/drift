/**
 * @file hasThumbnail.ts
 * @description Which MIME types of a linked folder's files the server can make a thumbnail of, so a tile asks only where one can exist.
 * Used by: the linked-folder rows and tiles.
 */
/** Types the server can make a thumbnail of; asking for others would only be a 404 per tile. */
export function hasThumbnail(mime: string): boolean {
  return mime.startsWith('image/') || mime === 'application/pdf' || mime.startsWith('audio/') || mime === 'application/epub+zip' || mime.includes('officedocument') || mime.includes('opendocument');
}
