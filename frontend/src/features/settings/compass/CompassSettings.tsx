/**
 * @file CompassSettings.tsx
 * @description Settings › Compass, with the structure of Harbour's on Frameer's settings kit. For the server owner: one card with Compass's state (Connected, Loading models, Not reachable, Not set up; version and device as its line) and Test, and the address and token (a row that opens in place; filled and locked when the server's environment sets them, as under Yard), the answer of a test under it; the AI features, a switch for each with how far its background work is ("212 of 230 photos read") and Catch up now beside the heading, which reads the rest at once instead of at night; and AI use, what Drift asked of Compass (CompassUsage). For the workspace owner (members see its state): People and faces (PeopleFacesSlot), moved here from Settings › Photos. For everyone: "Show AI text", their own choice to hide machine-written text and AI actions on all their devices. Without Compass Drift works as before; this page is the only place that says so.
 * Used by: SettingsPage (Compass).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { StatusWord, toastError, toastSuccess } from '@frameer/components';
import type { LineName } from '@frameer/icons/LineIcon';
import { FIELD, Group, Note, ROW_BUTTON, Row, SAVE_BUTTON, SwitchRow } from '@frameer/settings';
import { compassCatchUp, fetchCompassSettings, saveCompassSettings, testCompass, type SwitchFeature, type CompassSettings as Settings } from '@/api/compassApi';
import { useCompassStore } from '@/stores/compassStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { useUnsavedText } from '../unsavedText';
import { FEATURE_TEXT, progressLine } from './compassText';
import { CompassUsage } from './CompassUsage';
import { PeopleFacesSlot } from './PeopleFacesSlot';

const LINES: Record<SwitchFeature, LineName> = { pictures: 'photos', meaning: 'search', rewrite: 'wand', faces: 'people' };
const POLL_MS = 5000;

function StateWord({ settings }: { settings: Settings }) {
  switch (settings.state) {
    case 'connected':
      return <StatusWord tone="ok">Connected</StatusWord>;
    case 'loading':
      return <StatusWord tone="quiet">Loading models</StatusWord>;
    case 'unreachable':
      return <StatusWord tone="bad">Not reachable</StatusWord>;
    case 'off':
      return <StatusWord tone="quiet">Not set up</StatusWord>;
  }
}

function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** The address and token: a row that opens in place to the two fields and Save (or, locked by the environment, a row that says so). */
function Connection({ settings, onSaved, onTest, busy: testing }: { settings: Settings; onSaved: (s: Settings) => void; onTest: (typed: { url: string; token: string }) => void; busy: boolean }) {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId) ?? '';
  const [open, setOpen] = useState(settings.state === 'off' && !settings.locked);
  const [url, setUrl] = useState(settings.url);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = settings.url ? settings.url.replace(/^https?:\/\//, '') : 'Not set';
  useUnsavedText('compass-connection', open && (url.trim() !== settings.url || token !== ''));
  if (settings.locked) return <Row line="server" label="Address" hint="Set by the server (DRIFT_COMPASS_URL)" value={shown} testId="compass-address" />;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      onSaved(await saveCompassSettings(workspace, token ? { url: url.trim(), token } : { url: url.trim() }));
      setToken('');
      setOpen(false);
      toastSuccess('Saved');
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row line="server" label="Address" hint={settings.tokenSet ? 'Token saved' : 'And its token'} value={shown} open={open} onOpenChange={setOpen} testId="compass-address">
      <form className="space-y-2.5" aria-label="Compass address" onSubmit={(event) => void save(event)}>
        <Field label="Address">{(id) => <input id={id} type="url" className={FIELD} placeholder="http://compass:8040" value={url} onChange={(e) => setUrl(e.target.value)} />}</Field>
        <Field label="Token">{(id) => <input id={id} type="password" autoComplete="off" className={FIELD} placeholder={settings.tokenSet ? 'Kept' : 'From compass token add drift'} value={token} onChange={(e) => setToken(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2">
          <button type="button" className={ROW_BUTTON} disabled={busy || testing || url.trim() === ''} onClick={() => onTest({ url: url.trim(), token })}>
            Test
          </button>
          <button type="submit" className={SAVE_BUTTON} disabled={busy || (url.trim() === settings.url && token === '')}>
            Save
          </button>
        </div>
      </form>
    </Row>
  );
}

function OwnerPart() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId) ?? '';
  const [settings, setSettings] = useState<Settings | null>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState<{ ok: boolean; words: string } | null>(null);
  const reload = useCallback(() => {
    fetchCompassSettings(workspace).then(setSettings, () => setDenied(true));
  }, [workspace]);
  useEffect(reload, [reload]);
  const working = settings?.state === 'loading' || Object.values(settings?.progress ?? {}).some((p) => p.done < p.total);
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(() => !document.hidden && reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [working, reload]);
  if (denied) return <Note>Only the server owner sets up Compass.</Note>;
  if (!settings) return <Group><Row line="sparkle" label="Compass" value="…" /></Group>;
  const saved = (next: Settings) => {
    setSettings(next);
    void useCompassStore.getState().load();
  };
  /** Tests the saved connection, or the address and token typed in the open row before they are saved. */
  const test = async (typed?: { url: string; token: string }) => {
    setBusy(true);
    try {
      const r = await testCompass(typed);
      setTested({ ok: r.ok, words: r.ok ? `Answers · Compass ${r.version ?? ''} on ${r.device ?? '?'} · ${r.ms ?? 0} ms` : `Does not answer: ${r.error ?? 'no reply'}` });
    } catch (error) {
      setTested({ ok: false, words: error instanceof Error ? error.message : 'Could not test' });
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (id: SwitchFeature, on: boolean) => {
    setBusy(true);
    const off = settings.features.filter((f) => f.switch && (f.id === id ? !on : !f.on)).map((f) => f.id);
    try {
      saved(await saveCompassSettings(workspace, { off }));
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };
  const catchUp = async () => {
    setBusy(true);
    try {
      setSettings(await compassCatchUp(workspace));
      toastSuccess('Catching up now');
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'Could not start');
    } finally {
      setBusy(false);
    }
  };
  const loading = settings.loading?.map((l) => `${l.name} ${Math.round(l.progress * 100)}%`).join(', ');
  const live = settings.state === 'connected' || settings.state === 'loading';
  const pad = (h: number) => String(h).padStart(2, '0');
  return (
    <>
      <Group
        label="Compass"
        foot={
          tested || (settings.state === 'unreachable' && settings.error) ? (
            <Note role={tested ? 'status' : 'alert'} testId="compass-test-result">
              {tested ? tested.words : settings.error}
            </Note>
          ) : undefined
        }
      >
        <Row
          line="sparkle"
          label="Compass"
          hint={live ? `Compass ${settings.version ?? ''} on ${settings.device === 'cuda' ? 'a graphics card' : 'the processor'}${loading ? ` · loading ${loading}` : ''}` : 'The AI on your server; nothing leaves it'}
          control={
            <span className="flex flex-none items-center gap-3">
              <span className="text-[13px] text-[var(--ink-2)]" data-testid="compass-state">
                <StateWord settings={settings} />
              </span>
              {settings.state !== 'off' ? (
                <button type="button" className={ROW_BUTTON} disabled={busy} onClick={() => void test()} data-testid="compass-test">
                  Test
                </button>
              ) : null}
            </span>
          }
          testId="compass-status"
        />
        <Connection key={`${settings.url}:${settings.locked}`} settings={settings} onSaved={saved} onTest={(typed) => void test(typed)} busy={busy} />
      </Group>
      {settings.state === 'off' ? null : (
        <Group
          title="Features"
          action={
            <button type="button" className={ROW_BUTTON} disabled={busy || settings.state !== 'connected'} onClick={() => void catchUp()}>
              Catch up now
            </button>
          }
          foot={`New files and edits are read in the background; the rest at night (${pad(settings.night.start)}:30–${pad(settings.night.end)}:00).`}
        >
          {settings.features.map((f) => {
            const text = FEATURE_TEXT[f.id];
            const progress = settings.progress?.[f.id];
            const hint = !f.supported ? 'Compass does not offer this now' : f.on && progress ? progressLine(f.id, progress, settings.night) : text.line;
            // Faces have no switch here: People and faces, below, is their own group.
            return f.switch ? (
              <SwitchRow key={f.id} line={LINES[f.id]} label={text.name} hint={hint} on={f.on} disabled={busy || !f.supported} onChange={(on) => void toggle(f.id, on)} testId={`compass-feature-${f.id}`} />
            ) : null;
          })}
        </Group>
      )}
      {settings.state === 'off' ? null : <CompassUsage />}
    </>
  );
}

export function CompassSettings() {
  const hide = useCompassStore((s) => s.hideAi);
  return (
    <div className="flex flex-col gap-6" data-testid="compass-settings">
      <OwnerPart />
      <PeopleFacesSlot />
      <Group title="You">
        <SwitchRow line="hidden" label="Show AI text" hint="Its lines, suggestions and menu; on all your devices" on={!hide} onChange={(on) => useCompassStore.getState().setHideAi(!on)} testId="compass-show-ai" />
      </Group>
    </div>
  );
}
