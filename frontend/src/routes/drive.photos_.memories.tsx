/**
 * @file drive.photos_.memories.tsx
 * @description The `/drive/photos/memories` route: every memory as a grid of cards ("See all").
 */
import { createFileRoute } from '@tanstack/react-router';
import { MemoriesPage } from '@/features/drive/photos/MemoryRoutes';

export const Route = createFileRoute('/drive/photos_/memories')({ component: MemoriesPage });
