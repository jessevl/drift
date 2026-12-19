/**
 * @file downloadApi.test.ts
 * @description Tests that downloads are form posts to a hidden frame, with the token in the body and never in the URL.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ pb: { authStore: { token: 'secret-token' } } }));

const { downloadOne, downloadWorkspace, downloadZip } = await import('./downloadApi');

let submitted: { action: string; target: string; method: string; fields: Record<string, string> }[] = [];

beforeEach(() => {
  submitted = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    submitted.push({
      action: new URL(this.action).pathname + new URL(this.action).search,
      target: this.target,
      method: this.method,
      fields: Object.fromEntries([...new FormData(this).entries()].map(([k, v]) => [k, String(v)])),
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('downloads', () => {
  it('posts one item to its download URL with the token in the body', () => {
    downloadOne('abc');
    expect(submitted).toEqual([{ action: '/api/items/abc/download', target: 'drift-download-frame', method: 'post', fields: { token: 'secret-token' } }]);
    expect(document.querySelectorAll('iframe[name="drift-download-frame"]')).toHaveLength(1);
  });

  it('posts the whole workspace to its export with the token in the body', () => {
    downloadWorkspace('ws 1');
    expect(submitted).toEqual([{ action: '/api/workspaces/ws%201/export', target: 'drift-download-frame', method: 'post', fields: { token: 'secret-token' } }]);
  });

  it('asks for an older version in the query', () => {
    downloadOne('abc', 'v 1');
    expect(submitted[0]?.action).toBe('/api/items/abc/download?version=v%201');
  });

  it('posts a selection to the zip endpoint and reuses the frame', () => {
    downloadZip(['a', 'b']);
    downloadZip(['c']);
    expect(submitted.map((s) => [s.action, s.fields.ids])).toEqual([['/api/download/zip', 'a,b'], ['/api/download/zip', 'c']]);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(document.querySelector('form')).toBeNull();
  });
});
