/**
 * @file user.ts
 * @description A minimal stand-in for user-event on top of Testing Library's fireEvent: click, type into a field, press Escape.
 * Used by component tests. The project does not depend on user-event (AGENTS.md: only dependencies a step names).
 */
import { fireEvent } from '@testing-library/react';

export function setupUser() {
  return {
    click: async (element: Element) => {
      fireEvent.click(element);
    },
    /** Appends text to a field the way typing does: one change event with the new value. */
    type: async (element: Element, text: string) => {
      const field = element as HTMLInputElement;
      fireEvent.change(field, { target: { value: field.value + text } });
    },
    keyboard: async (keys: string) => {
      const key = /^\{(.+)\}$/.exec(keys)?.[1] ?? keys;
      fireEvent.keyDown(window, { key });
    },
  };
}
