/**
 * @file drive.photos_.people.index.tsx
 * @description The `/drive/photos/people` route: the People page of Photos.
 */
import { createFileRoute } from '@tanstack/react-router';
import { PeopleView } from '@/features/drive/photos/people/PeopleView';

export const Route = createFileRoute('/drive/photos_/people/')({ component: PeopleView });
