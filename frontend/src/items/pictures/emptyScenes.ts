/**
 * @file emptyScenes.ts
 * @description Which clay picture an empty state of a kind shows. Kept apart from the drawings, so the app root can ask without loading the clay kit; a kind without a picture keeps Frameer's line picture.
 * Used by: AppProviders (EmptyPictures) and empties.ts.
 */
/** The sections' own objects, which also breathe while a section opens. */
export type SectionScene = 'drive' | 'pages' | 'tasks' | 'whiteboards' | 'bases' | 'photos';
/** Every empty state's picture: a section's object, an album, the bin, a lantern held up when nothing was found, or one of the drive's lists' objects (a star, a mailbox, an hourglass, a desk bell). */
export type EmptyScene = SectionScene | 'album' | 'trash' | 'lantern' | 'starred' | 'shared' | 'recent' | 'activity';

export const EMPTY_SCENE: Readonly<Record<string, EmptyScene>> = {
  folder: 'drive',
  pages: 'pages',
  tasks: 'tasks',
  clear: 'tasks',
  whiteboards: 'whiteboards',
  bases: 'bases',
  photos: 'photos',
  albums: 'album',
  favorites: 'photos',
  trash: 'trash',
  search: 'lantern',
  starred: 'starred',
  shared: 'shared',
  recent: 'recent',
  activity: 'activity',
};
