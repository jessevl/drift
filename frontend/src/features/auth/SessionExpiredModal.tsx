/**
 * @file SessionExpiredModal.tsx
 * @description The prompt shown when the session ended while the app was open: it first tries to reconnect, and asks for a new sign-in only if that fails.
 * Ported from planneer@a73f6b2:frontend/src/components/auth/SessionExpiredModal.tsx
 *
 * Used by: the root route.
 */
import { useState } from 'react';
import { Loader2, Lock, RefreshCw } from '@/items/icons/lucide';
import { Button, Modal, ModalFooter } from '@frameer/components';
import { pb } from '@/api';

interface SessionExpiredModalProps {
  isOpen: boolean;
  /** Sign in again from the sign-in screen. */
  onSignIn: () => void;
}

export function SessionExpiredModal({ isOpen, onSignIn }: SessionExpiredModalProps) {
  const [reconnecting, setReconnecting] = useState(false);
  const [failed, setFailed] = useState(false);

  // If the server still accepts the token, a refresh brings the session back without a password.
  const reconnect = async () => {
    setReconnecting(true);
    setFailed(false);
    try {
      await pb.collection('users').authRefresh();
      window.location.reload();
    } catch {
      setFailed(true);
    } finally {
      setReconnecting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onSignIn}
      title="Session expired"
      showCloseButton={false}
      footer={
        <ModalFooter className="w-full">
          {failed ? (
            <Button variant="primary" className="flex-1 justify-center" onClick={onSignIn}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Sign in
            </Button>
          ) : (
            <Button variant="primary" className="flex-1 justify-center" onClick={() => void reconnect()} disabled={reconnecting}>
              {reconnecting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
              {reconnecting ? 'Reconnecting…' : 'Reconnect'}
            </Button>
          )}
        </ModalFooter>
      }
    >
      <div className="py-4 text-center">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-[var(--color-warning-bg)]">
          <Lock className="h-8 w-8 text-[var(--color-warning-fg)]" aria-hidden="true" />
        </div>
        <p className="mb-2 text-[var(--ink-2)]">Your session has expired. This can happen after a period of inactivity.</p>
        <p className="text-sm text-[var(--ink-2)]">
          {failed ? 'We could not reconnect automatically. Please sign in again to continue.' : 'Reconnect to carry on where you were.'}
        </p>
      </div>
    </Modal>
  );
}
