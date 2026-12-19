/**
 * @file FocusSettings.tsx
 * @description Settings › Focus timer: the length of a work session and of the short and long breaks and how many sessions come before a long break, each a stepper row of Frameer's settings kit, and whether breaks and work sessions start by themselves (switch rows). Every change saves at once.
 * Ported from planneer@a73f6b2:frontend/src/components/settings/sections/PomodoroSettings.tsx
 *
 * Used by: the settings page.
 */
import { Group, StepperRow, SwitchRow } from '@frameer/settings';
import type { LineName } from '@frameer/icons/LineIcon';
import { usePomodoroStore, type PomodoroSettings } from '@/stores/pomodoroStore';

const DURATIONS = [
  { key: 'workDuration', label: 'Work', min: 1, max: 60, line: 'timer' },
  { key: 'breakDuration', label: 'Short break', min: 1, max: 30, line: 'pause' },
  { key: 'longBreakDuration', label: 'Long break', min: 1, max: 60, line: 'moon' },
] as const satisfies ReadonlyArray<{ key: keyof PomodoroSettings; label: string; min: number; max: number; line: LineName }>;

export function FocusSettings() {
  const settings = usePomodoroStore((s) => s.settings);
  const updateSettings = usePomodoroStore((s) => s.updateSettings);

  return (
    <div className="space-y-6" data-testid="focus-settings">
      <Group title="Session lengths">
        {DURATIONS.map(({ key, label, min, max, line }) => (
          <StepperRow key={key} line={line} label={label} value={settings[key]} min={min} max={max} unit="min" onChange={(value) => updateSettings({ [key]: value })} />
        ))}
        <StepperRow line="repeat" label="Long break after" value={settings.sessionsBeforeLongBreak} min={2} max={6} unit="sessions" onChange={(value) => updateSettings({ sessionsBeforeLongBreak: value })} />
      </Group>

      <Group title="Start by itself">
        <SwitchRow line="play" label="Start breaks automatically" on={settings.autoStartBreaks} onChange={(value) => updateSettings({ autoStartBreaks: value })} />
        <SwitchRow line="repeat" label="Start work sessions automatically" on={settings.autoStartWork} onChange={(value) => updateSettings({ autoStartWork: value })} />
      </Group>
    </div>
  );
}
