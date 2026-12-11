import { readFile } from "node:fs/promises";
import { env } from "../env";
import { AI_JSON_SCHEMA, buildUserPrompt, parseModelJson, SYSTEM_PROMPT, type AiProvider } from "./types";

/**
 * Free, local AI: an open-weights vision model served by Ollama on the same server
 * (https://github.com/ollama/ollama, MIT licence). No API key, no per-request cost,
 * and video frames never leave the server. On a small ARM CPU expect roughly
 * 1–5 minutes per analysis; jobs run in the background queue.
 * Docs: https://github.com/ollama/ollama/blob/main/docs/api.md
 */
export function ollamaProvider(): AiProvider {
  const model = env().AI_MODEL || "gemma3:4b";
  const base = env().OLLAMA_URL.replace(/\/$/, "");
  return {
    name: "ollama",
    model,
    maxFrames: 4,
    frameWidth: 512,
    async analyze(input) {
      const images = await Promise.all(input.framePaths.map(async (f) => (await readFile(f.path)).toString("base64")));
      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(env().AI_TIMEOUT_SEC * 1000),
        body: JSON.stringify({
          model,
          stream: false,
          format: AI_JSON_SCHEMA,
          options: { temperature: 0.5, num_ctx: 8192 },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: buildUserPrompt(input), images },
          ],
        }),
      }).catch((err: Error) => {
        if (err.name === "TimeoutError") throw new Error(`The local AI model took longer than ${env().AI_TIMEOUT_SEC}s. Try again, or use a smaller model.`);
        throw new Error(`Could not reach the local AI server at ${base}. Is Ollama running? (${err.message})`);
      });
      const data = (await res.json().catch(() => null)) as { message?: { content?: string }; error?: string } | null;
      if (!res.ok) {
        if (res.status === 404) throw new Error(`The local AI model "${model}" is not installed. Run: ollama pull ${model}`);
        throw new Error(`Local AI error: ${data?.error ?? `HTTP ${res.status}`}`);
      }
      return parseModelJson(data?.message?.content ?? "");
    },
  };
}
