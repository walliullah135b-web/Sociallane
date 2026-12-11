import { readFile, stat } from "node:fs/promises";
import { env } from "../env";
import { AI_JSON_SCHEMA, aiOutputSchema, buildUserPrompt, SYSTEM_PROMPT, type AiProvider } from "./types";

/**
 * Google Gemini understands full video including audio. Uses the Gemini Files
 * API (REST). Note: on Gemini's free tier Google may use prompts and uploaded
 * content to improve its products; use a paid tier for private content.
 */
const BASE = "https://generativelanguage.googleapis.com";

export function geminiProvider(): AiProvider {
  const model = env().AI_MODEL || "gemini-2.5-flash";
  const key = env().GEMINI_API_KEY!;
  const h = { "x-goog-api-key": key };

  async function uploadFile(path: string, mimeType: string, name: string) {
    const size = (await stat(path)).size;
    const start = await fetch(`${BASE}/upload/v1beta/files`, {
      method: "POST",
      headers: {
        ...h,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(size),
        "X-Goog-Upload-Header-Content-Type": mimeType,
        "content-type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: name.slice(0, 100) } }),
    });
    const url = start.headers.get("x-goog-upload-url");
    if (!start.ok || !url) throw new Error(`Gemini upload start failed: HTTP ${start.status}`);
    const up = await fetch(url, {
      method: "POST",
      headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize", "content-length": String(size) },
      body: new Uint8Array(await readFile(path)),
    });
    if (!up.ok) throw new Error(`Gemini upload failed: HTTP ${up.status}`);
    let file = (await up.json()).file;
    for (let i = 0; i < 60 && file.state === "PROCESSING"; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      file = await (await fetch(`${BASE}/v1beta/${file.name}`, { headers: h })).json();
    }
    if (file.state !== "ACTIVE") throw new Error(`Gemini could not process the video (state ${file.state})`);
    return file as { name: string; uri: string; mimeType: string };
  }

  return {
    name: "gemini",
    model,
    async analyze(input) {
      const file = await uploadFile(input.filePath, input.mimeType, input.filename);
      try {
        const res = await fetch(`${BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { ...h, "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ role: "user", parts: [{ fileData: { mimeType: file.mimeType, fileUri: file.uri } }, { text: buildUserPrompt({ ...input, framePaths: [] }) }] }],
            generationConfig: { responseMimeType: "application/json", responseJsonSchema: AI_JSON_SCHEMA, temperature: 0.8 },
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(`Gemini error: ${data?.error?.message ?? res.status}`);
        const text = data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
        if (!text) throw new Error(`Gemini returned no content (${data.candidates?.[0]?.finishReason ?? data.promptFeedback?.blockReason ?? "unknown"})`);
        return aiOutputSchema.parse(JSON.parse(text));
      } finally {
        await fetch(`${BASE}/v1beta/${file.name}`, { method: "DELETE", headers: h }).catch(() => {});
      }
    },
  };
}
