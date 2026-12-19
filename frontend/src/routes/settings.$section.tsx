/**
 * @file settings.$section.tsx
 * @description The `/settings/$section` route: one section of Settings on the stage (appearance, account, focus, shortcuts, members, storage, photos, security, import, integrations).
 */
import { createFileRoute } from '@tanstack/react-router';
import { SettingsSectionView } from '@/app/views/SettingsRoute';

export const Route = createFileRoute('/settings/$section')({
  component: function SettingsSection() {
    const { section } = Route.useParams();
    return <SettingsSectionView section={section} />;
  },
});
