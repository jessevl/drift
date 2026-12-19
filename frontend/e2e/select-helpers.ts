/**
 * @file select-helpers.ts
 * @description Drives the Frameer Select from Playwright: open the trigger, then click the option by value or by label, the way `selectOption` did for a native select.
 * Used by: the e2e specs that choose from a select.
 */
import type { Locator } from '@playwright/test';

/** Choose an option of a Select. A string is the option's value; `{ label }` matches its visible text. */
export async function pickOption(trigger: Locator, choice: string | { label: string }): Promise<void> {
  await trigger.click();
  const id = await trigger.getAttribute('aria-controls');
  const list = trigger.page().locator(`[id="${id ?? ''}"]`);
  const option = typeof choice === 'string' ? list.locator(`[role="option"][data-value="${choice}"]`) : list.getByRole('option', { name: choice.label, exact: true });
  await option.click();
}

/** The visible labels of a Select's options, read by opening it and closing it again. */
export async function optionLabels(trigger: Locator): Promise<string[]> {
  await trigger.click();
  const id = await trigger.getAttribute('aria-controls');
  const labels = (await trigger.page().locator(`[id="${id ?? ''}"] [role="option"]`).allTextContents()).map((t) => t.trim());
  await trigger.press('Escape');
  return labels;
}
