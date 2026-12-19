/**
 * @file fieldIcons.ts
 * @description The icon of each field type, so a column header, the base's field list and a record's property rows tell a text from a date from a link at a glance.
 * Used by: the grid header, the side panel (about this base, record properties).
 */
import { AlignLeft, CalendarDays, CircleChevronDown, CircleDot, Clock, File, FileText, Gauge, Hash, Link, Link2, ListChecks, ListOrdered, Mail, Paperclip, Phone, Search, Sigma, SquareCheck, SquareFunction, Star, Type, User, UserPen, UserPlus, type LucideIcon } from '@/items/icons/lucide';
import type { FieldType } from '@/items/bases/types';

const ICONS: Record<FieldType, LucideIcon> = {
  text: Type,
  longText: AlignLeft,
  number: Hash,
  checkbox: SquareCheck,
  select: CircleChevronDown,
  multiSelect: ListChecks,
  status: CircleDot,
  date: CalendarDays,
  rating: Star,
  progress: Gauge,
  url: Link,
  email: Mail,
  phone: Phone,
  member: User,
  attachment: Paperclip,
  relation: Link2,
  lookup: Search,
  rollup: Sigma,
  formula: SquareFunction,
  autoNumber: ListOrdered,
  createdTime: Clock,
  lastEditedTime: Clock,
  createdBy: UserPlus,
  lastEditedBy: UserPen,
  page: FileText,
  item: File,
};

/** The icon of a field type, drawn at the size the caller gives. */
export function FieldTypeIcon({ type, className = 'h-3.5 w-3.5' }: { type: FieldType; className?: string }) {
  const Icon = ICONS[type];
  return <Icon className={`flex-shrink-0 ${className}`} strokeWidth={1.7} aria-hidden="true" />;
}
