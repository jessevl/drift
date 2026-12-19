/**
 * @file ShareApp.tsx
 * @description The root of the public bundle: picks the share page (`/s/<token>`), the file request page (`/r/<token>`) or the public form page (`/f/<token>`) from the address, and applies the light or dark theme of the visitor's system.
 * Used by: main.tsx.
 */
import ThemeInitializer from '@frameer/components/ui/ThemeInitializer';
import { FormPage } from './FormPage';
import { RequestPage } from './RequestPage';
import { MessageCard, ShareFrame } from './ShareFrame';
import { SharePage } from './SharePage';
import { parseAddress } from './address';

export function ShareApp() {
  const address = parseAddress(window.location.pathname);
  return (
    <>
      <ThemeInitializer theme="system" />
      {address?.kind === 's' ? (
        <SharePage token={address.token} />
      ) : address?.kind === 'r' ? (
        <RequestPage token={address.token} />
      ) : address?.kind === 'f' ? (
        <FormPage token={address.token} />
      ) : (
        <ShareFrame wide={false}>
          <MessageCard title="This link is no longer available">Check the address, or ask the person who sent it for a new link.</MessageCard>
        </ShareFrame>
      )}
    </>
  );
}
