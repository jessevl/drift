/**
 * @file vitest.setup.ts
 * @description Global Vitest setup: jest-dom matchers and an in-memory IndexedDB for every test; for tests in jsdom also DOM cleanup and stubs for browser APIs jsdom lacks.
 * Ported from planneer@a73f6b2:frontend/vitest.setup.ts
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { afterEach, vi } from 'vitest';

// Tests of plain modules run in Node (see vitest.config.ts): no window to stub, and no need to load React Testing Library.
if (typeof window !== 'undefined') {
  const { cleanup } = await import('@testing-library/react');
  afterEach(() => {
    cleanup();
  });

  // jsdom has no layout, so no scrolling into view.
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => undefined;

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  class ObserverStub {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    takeRecords = vi.fn(() => []);
  }
  globalThis.ResizeObserver = ObserverStub as unknown as typeof ResizeObserver;
  globalThis.IntersectionObserver = ObserverStub as unknown as typeof IntersectionObserver;

  window.scrollTo = vi.fn();
}
