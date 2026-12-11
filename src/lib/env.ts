import { z } from "zod";

/**
 * Centralised, validated server configuration. Never import this from client
 * components: every value here is server-only.
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  // 32 random bytes, base64. Used for AES-256-GCM encryption of OAuth tokens.
  TOKEN_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, {
    message: "TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)",
  }),
  CRON_SECRET: z.string().optional(),
  // "allowlist": only ADMIN_EMAILS and ALLOWED_SIGNUP_EMAILS can create accounts (use this on a public server).
  // "first-user": only one account can ever be created (the desktop app: a private, single-user app).
  REGISTRATION_MODE: z.enum(["open", "allowlist", "first-user"]).default("open"),
  ALLOWED_SIGNUP_EMAILS: z.string().default(""),

  // Storage
  STORAGE_DRIVER: z.enum(["s3", "local"]).default("local"),
  LOCAL_STORAGE_DIR: z.string().default("./storage"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(2048),
  // Local storage safety (the $0 single-VM setup keeps videos on the VM's disk)
  LOCAL_UPLOAD_PART_MB: z.coerce.number().int().min(5).max(90).default(32),
  MIN_FREE_DISK_MB: z.coerce.number().int().min(0).default(4096),
  STORAGE_TOTAL_LIMIT_GB: z.coerce.number().positive().optional(),
  // Delete a video's file this many days after its last scheduled post finished (0 = keep forever).
  VIDEO_RETENTION_DAYS: z.coerce.number().int().min(0).default(30),

  // Email
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default("SocialLane <no-reply@localhost>"),

  // AI
  // ollama = free local open-source model on your own server (no API key, no per-use cost)
  // openai = any OpenAI-compatible endpoint you choose (e.g. a self-hosted server, or a provider with your own key)
  AI_PROVIDER: z.enum(["ollama", "openai", "anthropic", "gemini", "none"]).default("none"),
  AI_MODEL: z.string().optional(),
  AI_TIMEOUT_SEC: z.coerce.number().int().min(30).max(1800).default(900),
  OLLAMA_URL: z.string().url().default("http://127.0.0.1:11434"),
  OPENAI_BASE_URL: z.string().url().optional(),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  AI_FRAME_COUNT: z.coerce.number().int().min(2).max(16).default(8),

  // Platforms (an integration is "configured" only when its credentials exist)
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_VERSION: z.string().default("v26.0"),
  INSTAGRAM_APP_ID: z.string().optional(),
  INSTAGRAM_APP_SECRET: z.string().optional(),
  TIKTOK_CLIENT_KEY: z.string().optional(),
  TIKTOK_CLIENT_SECRET: z.string().optional(),
  X_CLIENT_ID: z.string().optional(),
  X_CLIENT_SECRET: z.string().optional(),
  // X has no free API tier for new developers: every post is billed to your X developer account.
  // The X integration stays switched off unless this is explicitly "true".
  X_ENABLE_PAID_API: z.enum(["true", "false"]).default("false"),

  // Worker
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  WORKER_POLL_MS: z.coerce.number().int().min(1000).default(15000),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** Test helper: forget cached env so tests can change process.env. */
export function resetEnvCache() {
  cached = null;
}

export const isProd = () => env().NODE_ENV === "production";
