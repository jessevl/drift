/**
 * @file LiveChoices.tsx
 * @description The two small forms inside the live photo prompts: a checkbox "Also delete the video part?" and the radio group "Photo" or "Photo and video".
 * Used by: liveDelete.
 */
import { useState } from "react";

export function VideoPartChoice({
  onChange,
}: {
  onChange: (alsoVideo: boolean) => void;
}) {
  const [checked, setChecked] = useState(true);
  return (
    <label className="flex items-center gap-2 text-sm text-[var(--ink)]">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          setChecked(event.target.checked);
          onChange(event.target.checked);
        }}
      />
      Also delete the video part?
    </label>
  );
}

export function DownloadChoice({
  onChange,
}: {
  onChange: (both: boolean) => void;
}) {
  const [both, setBoth] = useState(true);
  const option = (value: boolean, label: string) => (
    <label className="flex items-center gap-2 text-sm text-[var(--ink)]">
      <input
        type="radio"
        name="live-download"
        checked={both === value}
        onChange={() => {
          setBoth(value);
          onChange(value);
        }}
      />
      {label}
    </label>
  );
  return (
    <div
      role="radiogroup"
      aria-label="What to download"
      className="flex flex-col gap-1.5"
    >
      {option(false, "Photo")}
      {option(true, "Photo and video")}
    </div>
  );
}
