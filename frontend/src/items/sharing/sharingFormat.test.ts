/**
 * @file sharingFormat.test.ts
 * @description Tests the words of the sharing UI: expiry times and texts, and the one-line summaries of links and requests, and a link card's title and terms.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { FileRequest, ShareLink } from '@/api/sharingApi';
import { expiryFrom, expiryText, linkSummary, linkTerms, linkTitle, requestSummary } from './sharingFormat';

const NOW = Date.parse('2026-10-12T12:00:00Z');
const link: ShareLink = { id: 'l', item: 'i', itemName: 'Trip', itemType: 'folder', created: '2026-10-12 11:00:00.000Z', createdBy: 'u', expires: '', hasPassword: false, allowDownload: false, downloadLimit: 0, downloadCount: 0, openCount: 1, status: 'active' };

describe('expiry', () => {
  it('turns a choice of hours into a time, and never into nothing', () => {
    expect(expiryFrom(0, NOW)).toBeUndefined();
    expect(expiryFrom(24, NOW)).toBe('2026-10-13T12:00:00.000Z');
  });

  it('says when a link ends', () => {
    expect(expiryText('', NOW)).toBe('Never expires');
    expect(expiryText('2026-10-12 15:00:00.000Z', NOW)).toBe('Expires in 3 hours');
    expect(expiryText('2026-10-15 12:00:00.000Z', NOW)).toBe('Expires in 3 days');
    expect(expiryText('2026-10-10 12:00:00.000Z', NOW)).toBe('Expired 2 days ago');
  });
});

describe('summaries', () => {
  it('describes access, password, expiry, opens and downloads', () => {
    expect(linkSummary(link, NOW)).toBe('View only · Never expires · 1 open · 0 downloads');
    expect(linkSummary({ ...link, allowDownload: true, hasPassword: true, openCount: 3, downloadCount: 1, downloadLimit: 5 }, NOW)).toBe('View and download · Password · Never expires · 3 opens · 1 of 5 downloads');
    expect(linkSummary({ ...link, formView: 'v_form', openCount: 3 }, NOW)).toBe('Public form · Never expires');
  });

  it('titles a link card by what it allows and keeps its terms to one quiet line', () => {
    expect(linkTitle(link)).toBe('Can view');
    expect(linkTitle({ allowDownload: true })).toBe('Can download');
    expect(linkTerms(link, NOW)).toBe('Made 1 hour ago · never expires · opened 1 time');
    expect(linkTerms({ ...link, allowDownload: true, hasPassword: true, openCount: 3, downloadCount: 1, downloadLimit: 5 }, NOW)).toBe('Made 1 hour ago · password · never expires · 1 of 5 downloads · opened 3 times');
  });

  it('describes a request', () => {
    const request: FileRequest = { id: 'r', folder: 'f', folderName: 'Inbox', title: 'Photos', message: '', created: '', createdBy: 'u', expires: '', maxFileSize: 5 * 1024 * 1024, requireName: true, receivedCount: 2, status: 'active' };
    expect(requestSummary(request, NOW)).toBe('Photos · Never expires · 2 files received · up to 5.0 MB each');
  });
});
