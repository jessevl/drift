/**
 * @file i.$id.tsx
 * @description The `/i/$id` route: any item, rendered through the type registry.
 */
import { createFileRoute } from '@tanstack/react-router';
import { ItemRoute } from '@/app/views/RouteViews';

export const Route = createFileRoute('/i/$id')({ component: ItemRoute });
