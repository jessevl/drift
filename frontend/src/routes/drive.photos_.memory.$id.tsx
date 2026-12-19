/**
 * @file drive.photos_.memory.$id.tsx
 * @description The `/drive/photos/memory/$id` route: a memory's story. It is its own route (not a child of Photos) so the back button closes the story.
 */
import { createFileRoute } from '@tanstack/react-router';
import { MemoryStoryRoute } from '@/features/drive/photos/MemoryRoutes';

export const Route = createFileRoute('/drive/photos_/memory/$id')({
  component: function MemoryStory() {
    const { id } = Route.useParams();
    return <MemoryStoryRoute id={id} />;
  },
});
