/**
 * @file confirm-email-change.tsx
 * @description The `/confirm-email-change` route; the page is in features/auth/ConfirmEmailChangePage.tsx.
 */
import { createFileRoute } from '@tanstack/react-router';
import { ConfirmEmailChangePage } from '@/features/auth/ConfirmEmailChangePage';

export const Route = createFileRoute('/confirm-email-change')({ component: ConfirmEmailChangePage });
