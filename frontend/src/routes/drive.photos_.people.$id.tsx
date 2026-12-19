/**
 * @file drive.photos_.people.$id.tsx
 * @description The `/drive/photos/people/$id` route: one person's page.
 */
import { createFileRoute } from '@tanstack/react-router';
import { PersonPage } from '@/features/drive/photos/people/PersonPage';

export const Route = createFileRoute('/drive/photos_/people/$id')({
  component: function Person() {
    const { id } = Route.useParams();
    return <PersonPage key={id} id={id} />;
  },
});
