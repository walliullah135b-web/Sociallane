import { env } from "../env";
import { anthropicProvider } from "./anthropic";
import { geminiProvider } from "./gemini";
import type { AiProvider } from "./types";

let override: AiProvider | null | undefined;

/** Returns the configured provider, or null when AI is disabled/unconfigured. */
export function aiProvider(): AiProvider | null {
  if (override !== undefined) return override;
  const e = env();
  if (e.AI_PROVIDER === "anthropic" && e.ANTHROPIC_API_KEY) return anthropicProvider();
  if (e.AI_PROVIDER === "gemini" && e.GEMINI_API_KEY) return geminiProvider();
  return null;
}

export function __setAiProviderForTests(p: AiProvider | null | undefined) {
  override = p;
}

export * from "./types";
