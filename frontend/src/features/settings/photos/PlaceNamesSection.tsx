/**
 * @file PlaceNamesSection.tsx
 * @description Settings › Photos, Place names, a group of Frameer's settings kit rows: the built-in cities, regions and countries; the "More places, in your language" pack with its size shown before the download starts, its languages, progress, remove and retry; and the optional street-name service address with its privacy note. Everything that changes the server is for the server owner.
 * Used by: PhotosSettings.
 */
import { useId, useState } from "react";
import { Segmented, StatusWord, toastError, toastSuccess } from "@frameer/components";
import { FIELD, Group, ROW_BUTTON, Row, SAVE_BUTTON, StatusRow } from "@frameer/settings";
import { useUnsavedText } from "../unsavedText";
import { downloadSize, diskSize, removePack, savePhotosSettings, startPackDownload, type PackInfo } from "@/api/packsApi";
import { formatBytes } from "@/lib/format";
import type { PhotosData } from "./usePhotosData";

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function PackRow({ pack, canManage, offline, data }: { pack: PackInfo; canManage: boolean; offline: boolean; data: PhotosData }) {
  const [languages, setLanguages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const size = downloadSize(pack, languages);
  const run = async (action: () => Promise<PackInfo>, done: string) => {
    setBusy(true);
    try {
      data.setPack(await action());
      toastSuccess(done);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "That did not work");
    } finally {
      setBusy(false);
      void data.reload();
    }
  };
  const toggle = (code: string) => setLanguages((list) => (list.includes(code) ? list.filter((c) => c !== code) : [...list, code]));
  const percent = pack.total > 0 ? Math.min(100, Math.round((pack.done / pack.total) * 100)) : 0;
  const hasFiles = (pack.offlineFiles?.length ?? 0) > 0;

  const action =
    canManage && (pack.state === "available" || pack.state === "failed") ? (
      <button type="button" className={ROW_BUTTON} disabled={busy} onClick={() => void run(() => startPackDownload(pack.name, languages), "Download started")}>
        {pack.state === "failed" ? "Try again" : hasFiles && offline ? "Install from the server folder" : `Download · ${formatBytes(size)}`}
      </button>
    ) : canManage && pack.state === "installed" ? (
      <button type="button" className={ROW_BUTTON} disabled={busy} onClick={() => void run(() => removePack(pack.name), "Removed")}>
        Remove
      </button>
    ) : null;
  return (
    <>
      <Row
        line="globe"
        label={pack.title}
        hint={`${pack.description} · ${formatBytes(diskSize(pack))} · ${pack.licence}`}
        control={
          <span className="flex flex-none items-center gap-3 text-[13px] text-[var(--ink-2)]">
            {pack.state === "installed" ? <StatusWord tone="ok">Installed{pack.options.languages?.length ? ` · ${pack.options.languages.join(", ")}` : ""}</StatusWord> : null}
            {pack.state === "installing" ? <StatusWord tone="quiet">Downloading</StatusWord> : null}
            {pack.state === "failed" ? <StatusWord tone="bad">Failed</StatusWord> : null}
            {action}
          </span>
        }
        testId="places-pack"
      />
      {pack.state === "installing" ? (
        <div className="flex flex-col gap-1.5 px-3.5 py-2.5">
          <div className="flex justify-between text-[13px] text-[var(--ink)]">
            <span>
              {formatBytes(pack.done)} of {formatBytes(pack.total)}
            </span>
            <span className="text-[var(--ink-2)]">{percent}%</span>
          </div>
          <div role="progressbar" aria-label={`${pack.title} download`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 rounded-full bg-[var(--paper-3)]">
            <span className="block h-full rounded-full bg-[var(--ink-2)]" style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : null}
      {pack.state === "failed" && pack.error ? (
        <p role="alert" className="px-3.5 py-2.5 text-[12.5px] text-[var(--hue-red-ink)]">
          {pack.error}
        </p>
      ) : null}
      {canManage && pack.state === "available" && pack.languages?.length ? (
        <Row line="text" label="Names in other languages" hint={`Adds ${formatBytes(downloadSize(pack, ["x"]) - downloadSize(pack, []))} to the download`} value={languages.length ? `${languages.length} chosen` : "None"}>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-[var(--ink)]" aria-label="Languages">
            {pack.languages.map((code) => (
              <li key={code}>
                <label className="flex min-h-[32px] items-center gap-1.5 max-sm:min-h-[44px]">
                  <input type="checkbox" className="accent-[var(--coral)]" checked={languages.includes(code)} onChange={() => toggle(code)} />
                  {languageName(code)}
                </label>
              </li>
            ))}
          </ul>
        </Row>
      ) : null}
    </>
  );
}

function ServiceField({ data }: { data: PhotosData }) {
  const { settings } = data;
  const saved = settings?.service.url ?? "";
  const savedKind = settings?.service.kind ?? "nominatim";
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(saved);
  const [kind, setKind] = useState<"nominatim" | "photon">(savedKind);
  const [saving, setSaving] = useState(false);
  const id = useId();
  useUnsavedText("photos-place-service", open && (url.trim() !== saved || kind !== savedKind));
  const save = async () => {
    setSaving(true);
    try {
      data.setSettings(await savePhotosSettings({ service: { url: url.trim(), kind } }));
      toastSuccess(url.trim() ? "Place service saved" : "Place service turned off");
      setOpen(false);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not save the address");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Row line="server" label="Street and landmark names" hint="From your own service (optional)" value={saved ? `${saved.replace(/^https?:\/\//, "")} · ${savedKind === "photon" ? "Photon" : "Nominatim"}` : "Off"} open={open} onOpenChange={setOpen} testId="place-service">
      {/* Not a <form>: the segmented control's buttons would submit it. */}
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="text-[12.5px] font-medium text-[var(--ink-2)]">
          Street and landmark names from your own service (optional)
        </label>
        <input id={id} type="url" className={FIELD} placeholder="https://nominatim.example.lan" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            label="Kind of service"
            options={[
              { id: "nominatim", label: "Nominatim" },
              { id: "photon", label: "Photon" },
            ]}
            value={kind}
            onChange={setKind}
          />
          <button type="button" className={SAVE_BUTTON} disabled={saving} onClick={() => void save()}>
            Save
          </button>
        </div>
        <p className="text-[12.5px] text-[var(--ink-2)]">Photo positions are sent to this address, rounded to about 100 m. Leave it empty to stay fully offline.</p>
      </div>
    </Row>
  );
}

export function PlaceNamesSection({ data }: { data: PhotosData }) {
  const canManage = data.settings?.canManage ?? false;
  const places = data.packs.find((p) => p.name === "places");
  return (
    <Group
      title="Place names"
      testId="place-names"
      foot={
        <>
          {places ? <p>{places.attribution}. Drift only downloads when you press the button.</p> : null}
          {!canManage && !data.loading ? <p>Only the server owner can download more places or set a street-name service.</p> : null}
        </>
      }
    >
      <StatusRow line="places" label="Cities, regions and countries" hint="Built in: cities over 15,000 people, with borders so a photo near one gets the right country, and the seas" tone="ok" status="Built in" />
      {places ? <PackRow pack={places} canManage={canManage} offline={data.offline} data={data} /> : null}
      {canManage ? <ServiceField key={data.settings?.service.url ?? ""} data={data} /> : null}
    </Group>
  );
}
