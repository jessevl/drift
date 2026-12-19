/**
 * @file keepExtension.ts
 * @description The typed name of a rename with the file's extension kept once.
 * Used by: EditableName (parts.tsx).
 */

/** The typed name with the file's extension: a name that already ends in it (a full name typed over the selection) is not given it twice. */
export function keepExtension(name: string, ext: string): string {
  return ext !== '' && name.toLowerCase().endsWith(ext.toLowerCase()) && name.length > ext.length ? name : `${name}${ext}`;
}
