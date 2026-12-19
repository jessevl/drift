/**
 * @file FaceCircle.tsx
 * @description A person's or a face's round crop (the server cuts it from the photo's 768 px variant and sends a ready-to-use address), with a quiet silhouette while it loads or when there is none.
 * Used by: the People pages, the review queue, Quick Look's People section.
 */
import { useState } from "react";
import { UserRound } from "@/items/icons/lucide";

interface FaceCircleProps {
  /** The crop's address ("" when the person has no face left). */
  src: string;
  /** CSS pixels. */
  size: number;
  /** Outlined in coral (selected). */
  selected?: boolean;
  className?: string;
}

export function FaceCircle({ src, size, selected = false, className = "" }: FaceCircleProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = src !== "" && failed !== src;
  return (
    <span
      aria-hidden="true"
      data-testid="face-circle"
      className={`relative block flex-none overflow-hidden rounded-full bg-[var(--paper-3)] ${selected ? "outline outline-[2.5px] outline-offset-[3px] outline-[var(--coral)]" : ""} ${className}`}
      style={{ width: size, height: size }}
    >
      <span className="absolute inset-0 flex items-center justify-center text-[var(--ink-3)]">
        <UserRound style={{ width: size * 0.45, height: size * 0.45 }} strokeWidth={1.4} />
      </span>
      {showImage ? <img src={src} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setFailed(src)} className="absolute inset-0 h-full w-full object-cover" /> : null}
    </span>
  );
}
