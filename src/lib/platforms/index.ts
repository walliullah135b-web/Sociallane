import type { Platform } from "@prisma/client";
import { facebook } from "./facebook";
import { instagram } from "./instagram";
import { tiktok } from "./tiktok";
import type { PlatformAdapter } from "./types";
import { x } from "./x";
import { youtube } from "./youtube";

/**
 * Each platform is an independent adapter. A failure in one never affects
 * another: the engine handles posts one at a time and classifies errors per post.
 */
const adapters: Record<Platform, PlatformAdapter> = {
  YOUTUBE: youtube,
  FACEBOOK: facebook,
  INSTAGRAM: instagram,
  TIKTOK: tiktok,
  X: x,
};

let overrides: Partial<Record<Platform, PlatformAdapter>> = {};

export function getAdapter(p: Platform): PlatformAdapter {
  return overrides[p] ?? adapters[p];
}

/** Test hook: swap an adapter for a fake (integration tests never hit real APIs). */
export function __setAdapterForTests(p: Platform, a: PlatformAdapter | null) {
  if (a) overrides[p] = a;
  else delete overrides[p];
}
export function __resetAdapters() {
  overrides = {};
}

export const PLATFORMS: Platform[] = ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "TIKTOK", "X"];

export const platformSlug = (p: Platform) => p.toLowerCase();
export function platformFromSlug(slug: string): Platform | null {
  const up = slug.toUpperCase();
  return (PLATFORMS as string[]).includes(up) ? (up as Platform) : null;
}

export type { PlatformAdapter } from "./types";
