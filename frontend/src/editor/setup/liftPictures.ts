/**
 * @file liftPictures.ts
 * @description Pasting a web page: its pictures are taken out of the paragraphs and links around them, so each becomes an image block.
 * Used by: page-editor/text/clipboard/htmlToBlocks.
 */

/** Inline elements a web page wraps a picture in (its paragraph, a link, a figure): the picture is taken out of them to be a block of its own. */
const PICTURE_WRAPPERS = new Set(['P', 'FIGURE', 'PICTURE', 'A', 'SPAN', 'STRONG', 'EM', 'B', 'I', 'DIV']);

/**
 * Takes each picture from the web (`<img src="https://…">`) out of the paragraphs and links around it, in its place, so it becomes
 * an image block that points at its address (as "Image link" does); a part of a wrapper left empty goes. Without it a
 * paragraph of text would drop the picture in it. Returns whether there was any.
 */
export function liftPictures(body: HTMLElement): boolean {
  let lifted = false;
  for (const picture of body.querySelectorAll('img')) {
    if (!/^https?:\/\//i.test(picture.getAttribute('src') ?? '')) continue;
    lifted = true;
    // Each wrapper is split at the picture, so what came after it still comes after it.
    for (let host = picture.parentElement; host && host !== body && PICTURE_WRAPPERS.has(host.tagName); host = picture.parentElement) {
      const rest = host.cloneNode(false) as HTMLElement;
      while (picture.nextSibling) rest.append(picture.nextSibling);
      host.after(picture, rest);
      for (const part of [host, rest]) if (part.textContent?.trim() === '' && !part.querySelector('img')) part.remove();
    }
  }
  return lifted;
}
