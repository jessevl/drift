/**
 * @file whiteboards.tsx
 * @description The `/whiteboards` route: the whiteboard gallery.
 */
import { createFileRoute } from '@tanstack/react-router';
import { WhiteboardsView } from '@/app/views/RouteViews';

export const Route = createFileRoute('/whiteboards')({ component: WhiteboardsView });
