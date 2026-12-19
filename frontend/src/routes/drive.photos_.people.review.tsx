/**
 * @file drive.photos_.people.review.tsx
 * @description The `/drive/photos/people/review` route: the review queue of uncertain matches.
 */
import { createFileRoute } from '@tanstack/react-router';
import { ReviewView } from '@/features/drive/photos/people/ReviewView';

export const Route = createFileRoute('/drive/photos_/people/review')({ component: ReviewView });
