/**
 * @file lastSection.ts
 * @description The section each task list last got a task in through quick add, so the next task typed in that list lands in the same section (a shopping list is filled one aisle at a time). Remembered per list across sessions in localStorage; a list nothing was quick-added to, or a section that no longer exists (the caller checks), means "No section", which a sectioned list shows at its top.
 * Used by: the quick-add field, the add-task dialog.
 */
const KEY = 'drift-quick-add-sections';

function read(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (typeof raw !== 'object' || raw === null) return {};
    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

export function lastSectionOf(list: string | undefined): string | undefined {
  return list ? read()[list] : undefined;
}

/** A task added without a section leaves the memory as it is: the list keeps landing where it did. */
export function rememberSection(list: string, sectionId: string | undefined): void {
  if (!sectionId) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [list]: sectionId }));
  } catch {
    // Storage full or blocked: the memory is a convenience.
  }
}

/** "No section" chosen on purpose: the list lands at its top again, until another section is used. */
export function forgetSection(list: string): void {
  const rest = Object.fromEntries(Object.entries(read()).filter(([key]) => key !== list));
  try {
    localStorage.setItem(KEY, JSON.stringify(rest));
  } catch {
    // Storage full or blocked: the memory is a convenience.
  }
}

export function forgetSections(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
