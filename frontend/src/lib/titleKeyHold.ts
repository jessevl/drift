/**
 * @file titleKeyHold.ts
 * @description Holds the keys typed while a new page is on its way, so they land in its title. "+", Enter and the name typed at once: the page is made, opened and its title focused over a few hundred milliseconds, and the keys typed in that time went to whatever had the focus (the tree's + again, which a Space pressed and so reopened the add menu). From the moment a page is asked for until its title takes the focus, the printable keys and Backspace are held (and kept from the page behind); the title takes them as it focuses and types them in order. A hold ends by itself after a few seconds, or as soon as the focus is in another text field.
 * Used by: useCreate and the item menu's Add subpage (start it), PageTitle (takes the keys).
 */

/** The longest a hold waits for the title. */
const HOLD_MS = 3000;

let held: string[] | null = null;
/** Keys whose keydown was held: their keyup is kept from the page too (a Space's keyup clicks a focused button). */
const swallowUp = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(target.type));
}

function onKeyDown(event: KeyboardEvent) {
  if (held === null || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  // The focus reached a text field of its own (the title, or another the person chose): the keys are its now.
  if (isTextField(event.target)) {
    releaseTitleKeys();
    return;
  }
  if (event.key.length !== 1 && event.key !== 'Backspace') return;
  event.preventDefault();
  event.stopPropagation();
  held.push(event.key);
  swallowUp.add(event.key);
}

function onKeyUp(event: KeyboardEvent) {
  if (!swallowUp.delete(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
}

/** Starts holding the keys for the title of a page that is about to open. A text field that has the focus keeps its keys, so nothing is held then. */
export function holdTitleKeys(): void {
  if (typeof window === 'undefined' || isTextField(document.activeElement)) return;
  releaseTitleKeys();
  held = [];
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  timer = setTimeout(releaseTitleKeys, HOLD_MS);
}

/** Ends the hold; the keys held so far are dropped (the page did not come). */
export function releaseTitleKeys(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  held = null;
  window.removeEventListener('keydown', onKeyDown, true);
  // The keyups of held keys still to come are kept from the page; the listener goes once they are in.
  if (swallowUp.size === 0) window.removeEventListener('keyup', onKeyUp, true);
  else window.addEventListener('keyup', function drain() {
    if (swallowUp.size > 0) return;
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('keyup', drain, true);
  }, true);
}

/** The keys held for the title, in order; ends the hold. Empty when none were typed or no hold runs. */
export function takeTitleKeys(): string[] {
  const keys = held ?? [];
  releaseTitleKeys();
  return keys;
}

/** The title after the held keys: the first character replaces the selected name (the title opens selected), Backspace deletes the selection or the last character. */
export function typeIntoSelected(keys: string[]): string {
  let text = '';
  for (const key of keys) text = key === 'Backspace' ? text.slice(0, -1) : text + key;
  return text;
}
