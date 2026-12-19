/**
 * @file sharingFormat.ts
 * @description Plain helpers of the sharing UI: copying text, the public address of a link, the expiry choices, and the one-line summaries of links and requests.
 * Used by: the share dialog, its panels and the Shared view.
 */
import { toastError, toastSuccess } from '@frameer/components';
import type { FileRequest, ShareLink } from '@/api/sharingApi';
import { formatBytes, parseTime, relativeTime } from '@/lib/format';

/** Copies text and says so; a browser that refuses (no permission, no secure context) gets a hint to copy by hand. */
export async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toastSuccess(`${label} copied`);
  } catch {
    toastError(`Could not copy the ${label.toLowerCase()}. Select it and copy by hand.`);
  }
}

/** The address of a public page, from the path the server returned. */
export function publicUrl(path: string): string {
  return `${window.location.origin}${path}`;
}

/** Choices for how long a link works. The value is a number of hours; 0 is never. */
export const EXPIRY_CHOICES = [
  { hours: 0, label: 'Never' },
  { hours: 1, label: 'In 1 hour' },
  { hours: 24, label: 'In 1 day' },
  { hours: 24 * 7, label: 'In 7 days' },
  { hours: 24 * 30, label: 'In 30 days' },
  { hours: 24 * 90, label: 'In 90 days' },
] as const;

/** The RFC 3339 time that many hours from now, or undefined for never. */
export function expiryFrom(hours: number, now = Date.now()): string | undefined {
  return hours > 0 ? new Date(now + hours * 3_600_000).toISOString() : undefined;
}

/** "Expires in 3 days", "Expired 2 days ago" or "Never expires". */
export function expiryText(expires: string, now = Date.now()): string {
  if (!expires) return 'Never expires';
  const time = parseTime(expires);
  if (Number.isNaN(time)) return '';
  if (time <= now) return `Expired ${relativeTime(expires, now)}`;
  const hours = Math.round((time - now) / 3_600_000);
  if (hours < 24) return `Expires in ${Math.max(hours, 1)} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.round(hours / 24);
  return `Expires in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** One line about a link: access, password, expiry, opens and downloads. */
export function linkSummary(link: ShareLink, now = Date.now()): string {
  // A form link takes responses; it shows nothing, so opens and downloads say nothing about it.
  if (link.formView) return ['Public form', expiryText(link.expires, now)].join(' · ');
  const parts = [link.allowDownload ? 'View and download' : 'View only'];
  if (link.hasPassword) parts.push('Password');
  parts.push(expiryText(link.expires, now));
  parts.push(`${link.openCount} ${link.openCount === 1 ? 'open' : 'opens'}`);
  parts.push(link.downloadLimit > 0 ? `${link.downloadCount} of ${link.downloadLimit} downloads` : `${link.downloadCount} ${link.downloadCount === 1 ? 'download' : 'downloads'}`);
  return parts.join(' · ');
}

/** What a link allows, as the card title: "Can view" or "Can download". */
export function linkTitle(link: Pick<ShareLink, 'allowDownload'>): string {
  return link.allowDownload ? 'Can download' : 'Can view';
}

/** One quiet line of terms for a link card: when it was made, password, expiry and use. */
export function linkTerms(link: ShareLink, now = Date.now()): string {
  const parts = [`Made ${relativeTime(link.created, now)}`];
  if (link.hasPassword) parts.push('password');
  parts.push(expiryText(link.expires, now).toLowerCase());
  if (link.allowDownload) parts.push(link.downloadLimit > 0 ? `${link.downloadCount} of ${link.downloadLimit} downloads` : `${link.downloadCount} ${link.downloadCount === 1 ? 'download' : 'downloads'}`);
  parts.push(`opened ${link.openCount} ${link.openCount === 1 ? 'time' : 'times'}`);
  return parts.join(' · ');
}

/** One line about a file request. */
export function requestSummary(request: FileRequest, now = Date.now()): string {
  const parts = [request.title || 'File request', expiryText(request.expires, now), `${request.receivedCount} ${request.receivedCount === 1 ? 'file' : 'files'} received`];
  if (request.maxFileSize > 0) parts.push(`up to ${formatBytes(request.maxFileSize)} each`);
  return parts.join(' · ');
}
