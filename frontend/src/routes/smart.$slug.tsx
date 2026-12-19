/**
 * @file smart.$slug.tsx
 * @description The `/smart/$slug` route: a built-in smart folder (unsorted-uploads, big-and-forgotten).
 */
import { createFileRoute } from '@tanstack/react-router';
import { SmartBuiltinRoute } from '@/app/views/RouteViews';

export const Route = createFileRoute('/smart/$slug')({ component: SmartBuiltinRoute });
