import { readFile } from "node:fs/promises";
import { env } from "../env";
import { AI_JSON_SCHEMA, buildUserPrompt, parseModelJson, SYSTEM_PROMPT, type AiProvider } from "./types";

/**
 * Any server that speaks the OpenAI "chat completions" format: a self-hosted
 * llama.cpp / vLLM / LM Studio / Ollama (/v1) server, or a hosted provider you
 * pick and pay for (or use within its own free allowance) with your own key.
 * The key stays on the server; it is never sent to the browser.
 */
export function openAiCompatibleProvider(): AiProvider {
  const e = env();
  const model = e.AI_MODEL || "gemma3:4b";
  const base = (e.OPENAI_BASE_URL ?? "").replace(/\/$/, "");
  return {
    name: "openai-compatible",
    model,
    maxFrames: 6,
    frameWidth: 640,
    async analyze(input) {
      const images = await Promise.all(
        input.framePaths.map(async (f) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${(await readFile(f.path)).toString("base64")}` } })),
      );
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(e.OPENAI_API_KEY ? { authorization: `Bearer ${e.OPENAI_API_KEY}` } : {}) },
        signal: AbortSignal.timeout(e.AI_TIMEOUT_SEC * 1000),
        body: JSON.stringify({
          model,
          temperature: 0.5,
          response_format: { type: "json_schema", json_schema: { name: "video_text", schema: AI_JSON_SCHEMA } },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: [...images, { type: "text", text: buildUserPrompt(input) }] },
          ],
        }),
      }).catch((err: Error) => {
        if (err.name === "TimeoutError") throw new Error(`The AI server took longer than ${e.AI_TIMEOUT_SEC}s`);
        throw new Error(`Could not reach the AI server (${err.message})`);
      });
      const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string; refusal?: string } }[]; error?: { message?: string } } | null;
      if (res.status === 401 || res.status === 403) throw new Error("The AI server rejected the API key");
      if (res.status === 402 || res.status === 429) throw new Error(`The AI provider refused the request (HTTP ${res.status}: quota, rate limit or billing). SocialLane does not retry this automatically.`);
      if (!res.ok) throw new Error(`AI server error: ${data?.error?.message ?? `HTTP ${res.status}`}`);
      const msg = data?.choices?.[0]?.message;
      if (msg?.refusal) throw new Error("The AI model declined to analyse this video");
      return parseModelJson(msg?.content ?? "");
    },
  };
}
