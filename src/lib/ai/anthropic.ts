import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import { env } from "../env";
import { AI_JSON_SCHEMA, aiOutputSchema, buildUserPrompt, SYSTEM_PROMPT, type AiProvider } from "./types";

/**
 * Claude reads still frames sampled evenly across the video (Claude accepts
 * images, not video files). Audio is not analysed by this provider.
 */
export function anthropicProvider(): AiProvider {
  const model = env().AI_MODEL || "claude-opus-5-5";
  const client = new Anthropic({ apiKey: env().ANTHROPIC_API_KEY });
  return {
    name: "anthropic",
    model,
    async analyze(input) {
      const images: Anthropic.Beta.BetaImageBlockParam[] = await Promise.all(
        input.framePaths.map(async (f) => ({
          type: "image" as const,
          source: { type: "base64" as const, media_type: "image/jpeg" as const, data: (await readFile(f.path)).toString("base64") },
        })),
      );
      const response = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: (process.env.AI_EFFORT as "low" | "medium" | "high") || "low", format: { type: "json_schema", schema: AI_JSON_SCHEMA as unknown as Record<string, unknown> } },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: [...images, { type: "text", text: buildUserPrompt(input) }] }],
      });
      if (response.stop_reason === "refusal") throw new Error("The AI model declined to analyse this video");
      if (response.stop_reason === "max_tokens") throw new Error("The AI response was cut off; please try again");
      const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      return aiOutputSchema.parse(JSON.parse(text));
    },
  };
}
