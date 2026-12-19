/**
 * @file usePhoneLink.ts
 * @description The state of one "Add a phone" attempt: make a grant, count down to its end, poll the device list until a device with this grant's id appears, and say when the code ran out.
 * Used by: AddPhone.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { listAppPasswords, type AppPassword } from '@/api/appPasswordsApi';
import { createDeviceGrant, type DeviceGrant } from '@/api/devicesApi';

/** How often the list is read while a code is open. */
export const POLL_MS = 2000;

export type PhoneLink =
  | { phase: 'idle' }
  | { phase: 'making' }
  | { phase: 'open'; grant: DeviceGrant; secondsLeft: number }
  | { phase: 'expired' }
  | { phase: 'claimed'; device: AppPassword }
  | { phase: 'failed' };

export function usePhoneLink(onList: (list: AppPassword[]) => void) {
  const [link, setLink] = useState<PhoneLink>({ phase: 'idle' });
  const grant = link.phase === 'open' ? link.grant : null;
  const onListRef = useRef(onList);
  useEffect(() => {
    onListRef.current = onList;
  });

  const start = useCallback(async () => {
    setLink({ phase: 'making' });
    try {
      const made = await createDeviceGrant({});
      setLink({ phase: 'open', grant: made, secondsLeft: Math.max(0, Math.round((Date.parse(made.expires) - Date.now()) / 1000)) });
    } catch {
      setLink({ phase: 'failed' });
    }
  }, []);

  const close = useCallback(() => setLink({ phase: 'idle' }), []);

  useEffect(() => {
    if (!grant) return;
    const deadline = Date.parse(grant.expires);
    let live = true;
    const poll = async () => {
      try {
        const list = await listAppPasswords();
        if (!live) return;
        onListRef.current(list);
        const device = list.find((row) => row.grantId === grant.id);
        if (device) setLink({ phase: 'claimed', device });
      } catch {
        // A failed poll is tried again at the next tick; the countdown still ends the attempt.
      }
    };
    const tick = () => {
      const left = Math.round((deadline - Date.now()) / 1000);
      if (left <= 0) {
        // One last look: a phone that claimed in the final second.
        void poll().then(() => live && setLink((now) => (now.phase === 'open' ? { phase: 'expired' } : now)));
        return;
      }
      setLink((now) => (now.phase === 'open' ? { ...now, secondsLeft: left } : now));
    };
    const polling = setInterval(() => void poll(), POLL_MS);
    const counting = setInterval(tick, 1000);
    return () => {
      live = false;
      clearInterval(polling);
      clearInterval(counting);
    };
  }, [grant]);

  return { link, start, close };
}
