/**
 * @file select.ts
 * @description Chooses an option of a Frameer Select in a component test: open the trigger, click the option whose value or text matches.
 * Used by: component tests.
 */
import { fireEvent } from '@testing-library/react';

export function chooseOption(trigger: HTMLElement, choice: string): void {
  fireEvent.click(trigger);
  const id = trigger.getAttribute('aria-controls');
  const list = id ? document.getElementById(id) : null;
  if (!list) throw new Error('The select did not open a list');
  const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
  const hit = options.find((o) => o.dataset.value === choice) ?? options.find((o) => o.textContent === choice);
  if (!hit) throw new Error(`No option "${choice}" in the list`);
  fireEvent.click(hit);
}

/** The values of a select's options, read by opening it and closing it again. */
export function optionValues(trigger: HTMLElement): string[] {
  fireEvent.click(trigger);
  const id = trigger.getAttribute('aria-controls');
  const values = Array.from(document.getElementById(id ?? '')?.querySelectorAll<HTMLElement>('[role="option"]') ?? []).map((o) => o.dataset.value ?? '');
  fireEvent.click(trigger);
  return values;
}
