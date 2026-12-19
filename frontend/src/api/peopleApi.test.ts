/**
 * @file peopleApi.test.ts
 * @description Tests that member names come from the members endpoint, so a co-member's name resolves even though the users collection only shows a person themselves.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('./membersApi', () => ({
  fetchMembers: vi.fn(() =>
    Promise.resolve([
      { id: 'm1', user: 'u1', role: 'owner', name: 'Ines', email: 'ines@example.test' },
      { id: 'm2', user: 'u2', role: 'member', name: '', email: 'sam@example.test' },
    ]),
  ),
}));

const { fetchPeople } = await import('./peopleApi');

describe('fetchPeople', () => {
  it('names every member, falling back to the address', async () => {
    expect(await fetchPeople('w1')).toEqual([
      { id: 'u1', name: 'Ines' },
      { id: 'u2', name: 'sam@example.test' },
    ]);
  });
});
