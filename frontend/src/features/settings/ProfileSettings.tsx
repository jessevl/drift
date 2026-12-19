/**
 * @file ProfileSettings.tsx
 * @description Settings › Profile, as Harbour's: one card of Frameer's settings kit rows: the name and the e-mail address (typed text with Save; a new address gets a confirmation link and only changes once it is followed), whether the address is verified (with "Send again"), and the time zone. Under Yard the name and address are Yard's: locked rows lead to Yard's account page.
 * Ported from planneer@a73f6b2:frontend/src/components/settings/sections/AccountSettings.tsx
 *
 * The password, Sign out and Delete account are on Settings › Sign-in and security.
 * Used by: the settings page.
 */
import { useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { ManagedByYard } from '@frameer/shell/ManagedParts';
import { Group, Row, StatusRow, TextRow } from '@frameer/settings';
import { useSuiteInfo } from '@/stores/suiteStore';
import { requestErrorMessage, useAuthStore } from '@/stores/authStore';
import { TimeZoneSection } from './TimeZoneSection';
import { useUnsavedText } from './unsavedText';

/** Runs a request and says how it went; a failure is thrown on to the row, which keeps its field open. */
async function report(task: () => Promise<void>, success: string, failure: string): Promise<void> {
  try {
    await task();
    toastSuccess(success);
  } catch (error) {
    const words = requestErrorMessage(error, failure);
    toastError(words);
    throw new Error(words, { cause: error });
  }
}

export function ProfileSettings() {
  const user = useAuthStore((s) => s.user);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const changeEmail = useAuthStore((s) => s.changeEmail);
  const requestVerification = useAuthStore((s) => s.requestVerification);
  const suite = useSuiteInfo();
  const yardAccount = `${suite.yardUrl}/account`;
  const [sending, setSending] = useState(false);

  const resend = async () => {
    if (!user) return;
    setSending(true);
    try {
      await requestVerification(user.email);
      toastSuccess('Verification e-mail sent');
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not send the e-mail'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="account-settings">
      {suite.managed ? <ManagedByYard things="Your name and address" verb="are" href={yardAccount} /> : null}
      <Group title="You">
        {suite.managed ? (
          <>
            <Row line="rename" label="Name" hint="Change in Yard" value={user?.name ?? ''} href={yardAccount} external testId="locked-row" />
            <Row line="mail" label="E-mail address" hint="Change in Yard" value={user?.email ?? ''} href={yardAccount} external testId="locked-row" />
          </>
        ) : (
          <>
            <TextRow
              line="rename"
              label="Name"
              value={user?.name ?? ''}
              placeholder="Your name"
              autoComplete="name"
              useUnsaved={useUnsavedText}
              dirtyKey="profile-name"
              onSave={(name) => report(() => updateProfile({ name }), 'Profile updated', 'Could not update the profile')}
              testId="profile-name"
            />
            <TextRow
              line="mail"
              label="E-mail address"
              fieldLabel="New e-mail address"
              type="email"
              autoComplete="email"
              value={user?.email ?? ''}
              placeholder="new-address@example.com"
              saveLabel="Send confirmation"
              useUnsaved={useUnsavedText}
              dirtyKey="profile-email"
              onSave={(email) => report(() => changeEmail(email), `Confirmation sent to ${email}`, 'Could not request the change')}
              testId="profile-email"
            />
          </>
        )}
        {user ? (
          <StatusRow
            line="checkcircle"
            label="Address"
            tone={user.verified ? 'ok' : 'warn'}
            status={user.verified ? 'Verified' : 'Not verified'}
            action={user.verified ? undefined : sending ? 'Sending…' : 'Send again'}
            actionBusy={sending}
            onAction={() => void resend()}
            testId="email-verified"
          />
        ) : null}
        <TimeZoneSection />
      </Group>
    </div>
  );
}
