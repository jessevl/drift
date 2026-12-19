/**
 * @file verify-email.tsx
 * @description The `/verify-email` route; the page is in features/auth/VerifyEmailPage.tsx.
 */
import { createFileRoute } from '@tanstack/react-router';
import { VerifyEmailPage } from '@/features/auth/VerifyEmailPage';

export const Route = createFileRoute('/verify-email')({ component: VerifyEmailPage });
