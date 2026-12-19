/**
 * @file useNow.ts
 * @description The minutes after midnight now, renewed every 30 s: where the timeline draws its now line and how the phone's schedule splits earlier, now and later.
 * Used by: AgendaTimeline, PhoneSchedule.
 */
import { useEffect, useState } from 'react';

const nowMinutes = (): number => {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
};

export function useNow(): number {
  const [now, setNow] = useState(nowMinutes);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(nowMinutes()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
