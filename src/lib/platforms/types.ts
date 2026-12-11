import type { Platform } from "@prisma/client";

export interface TokenSet {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  refreshExpiresAt?: Date | null;
  scopes: string[];
}

export interface ConnectedIdentity {
  externalId: string;
  displayName: string;
  username?: string | null;
  avatarUrl?: string | null;
  tokens: TokenSet;
  meta?: Record<string, unknown>;
}

export interface PublishPostInput {
  id: string;
  title: string;
  caption: string;
  description: string;
  hashtags: string[];
  options: Record<string, unknown>;
  idempotencyKey: string;
}

export interface PublishVideoInput {
  storageKey: string;
  thumbnailKey: string | null;
  sizeBytes: number;
  mimeType: string;
  durationSec: number | null;
  width: number | null;
  height: number | null;
}

export interface PublishContext {
  post: PublishPostInput;
  video: PublishVideoInput;
  account: { externalId: string; username: string | null; accessToken: string; meta: Record<string, unknown> };
  /** Checkpoints persisted on the post (remoteState) so that a crash can resume safely. */
  state: Record<string, unknown>;
  saveState(patch: Record<string, unknown>): Promise<void>;
  log(event: string, message: string, data?: Record<string, unknown>): Promise<void>;
  /** Read bytes [start, end] (inclusive) of the video. */
  readRange(start: number, end: number): Promise<Buffer>;
  /** Time-limited public URL for platforms that pull the file (Meta). */
  publicVideoUrl(ttlSec: number): Promise<string>;
  readThumbnail(): Promise<Buffer | null>;
}

export type PublishOutcome =
  | { status: "published"; remoteId: string; url?: string | null }
  | { status: "processing"; remoteId?: string | null; checkAfterSec: number };

export interface Metrics {
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
}

export interface PlatformAdapter {
  platform: Platform;
  label: string;
  /** True when the app's client credentials are present in the environment. */
  isConfigured(): boolean;
  /** Human-readable requirements shown in the UI and docs. */
  requirements: string[];
  scopes(): string[];
  usesPkce: boolean;
  authorizeUrl(p: { state: string; codeChallenge?: string; redirectUri: string }): string;
  exchangeCode(p: { code: string; codeVerifier?: string; redirectUri: string }): Promise<ConnectedIdentity[]>;
  refresh?(t: { refreshToken: string | null; accessToken: string }): Promise<TokenSet>;
  revoke?(t: { accessToken: string; refreshToken: string | null }): Promise<void>;
  /** Cheap authenticated call that throws an AUTH PublishError when access was revoked. */
  healthCheck?(a: { accessToken: string; externalId: string }): Promise<void>;
  publish(ctx: PublishContext): Promise<PublishOutcome>;
  checkStatus(ctx: PublishContext, remoteId: string | null): Promise<PublishOutcome>;
  /** Only real values returned by the platform API; null when unavailable. */
  fetchMetrics?(a: { accessToken: string; externalId: string; remoteId: string; scopes: string[] }): Promise<Metrics | null>;
  /** Whether fetching metrics costs money (X pay-per-use). Such fetches are only done on demand. */
  metricsCostMoney?: boolean;
}
