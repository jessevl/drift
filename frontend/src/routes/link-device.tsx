/**
 * @file link-device.tsx
 * @description The `/link-device` route: the confirmation screen a phone opens in the browser to link itself. It needs a session; the root layout shows the sign-in first and keeps the address, so the query survives.
 */
import { createFileRoute } from '@tanstack/react-router';
import { LinkDevicePage } from '@/features/devices/LinkDevicePage';

export const Route = createFileRoute('/link-device')({
  component: LinkDevicePage,
});
