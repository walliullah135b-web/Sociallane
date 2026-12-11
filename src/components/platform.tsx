import { siFacebook, siInstagram, siTiktok, siX, siYoutube } from "simple-icons";
import { cx } from "./cx";

export type PlatformKey = "TIKTOK" | "FACEBOOK" | "YOUTUBE" | "INSTAGRAM" | "X";

export const PLATFORM_META: Record<PlatformKey, { label: string; path: string; color: string }> = {
  YOUTUBE: { label: "YouTube", path: siYoutube.path, color: "#FF0000" },
  FACEBOOK: { label: "Facebook", path: siFacebook.path, color: "#0866FF" },
  INSTAGRAM: { label: "Instagram", path: siInstagram.path, color: "#E4405F" },
  TIKTOK: { label: "TikTok", path: siTiktok.path, color: "#000000" },
  X: { label: "X", path: siX.path, color: "#000000" },
};
export const PLATFORM_ORDER: PlatformKey[] = ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK", "X"];

export function PlatformIcon({ platform, className, mono }: { platform: PlatformKey; className?: string; mono?: boolean }) {
  const m = PLATFORM_META[platform];
  const dark = m.color === "#000000";
  return (
    <svg role="img" aria-label={m.label} viewBox="0 0 24 24" className={cx("h-4 w-4 shrink-0", dark && !mono && "dark:fill-white", className)} fill={mono ? "currentColor" : m.color}>
      <title>{m.label}</title>
      <path d={m.path} />
    </svg>
  );
}
