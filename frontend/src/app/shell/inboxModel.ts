/**
 * @file inboxModel.ts
 * @description What a notification of the inbox says ("mentioned you in a comment on") and where it leads (the record, else the item). Pure.
 * Used by: the inbox button.
 */
import type { DriftNotification } from '@/api/notificationsApi';
import { itemHref, recordHref } from '@/items/hrefs';

/** What happened, after the actor's name. */
export function notificationVerb(kind: DriftNotification['kind']): string {
  switch (kind) {
    case 'mention':
      return 'mentioned you in a comment on';
    case 'cell':
      return 'mentioned you in';
    case 'comment':
      return 'commented on';
  }
}

/** Where a notification leads: the record when it names one, else the item. */
export function notificationHref(n: Pick<DriftNotification, 'base' | 'row' | 'item'>): string | null {
  if (n.base && n.row) return recordHref(n.base, n.row);
  if (n.item) return itemHref(n.item);
  return null;
}
