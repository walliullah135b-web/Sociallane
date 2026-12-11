import { z } from "zod";
import { normalizeHashtag } from "../safety/content";

export interface AiInput {
  filePath: string;
  framePaths: { path: string; atSec: number }[];
  mimeType: string;
  filename: string;
  durationSec: number;
  width: number;
  height: number;
  userNotes?: string;
  avoid: string[]; // previously suggested titles, to avoid repetition on regenerate
}

export const aiOutputSchema = z.object({
  summary: z.string().min(1),
  titles: z.array(z.string()).min(1),
  captions: z.array(z.string()).min(1),
  hashtags: z.array(z.string()),
  description: z.string(),
  platform: z
    .object({
      youtube: z.object({ title: z.string(), description: z.string() }).partial().optional(),
      tiktok: z.object({ caption: z.string() }).partial().optional(),
      instagram: z.object({ caption: z.string() }).partial().optional(),
      facebook: z.object({ caption: z.string() }).partial().optional(),
      x: z.object({ text: z.string() }).partial().optional(),
    })
    .partial()
    .optional(),
});

export type AiOutput = z.infer<typeof aiOutputSchema>;

export interface AiProvider {
  name: string;
  model: string;
  /** Small local models work better (and much faster on CPU) with fewer, smaller frames. */
  maxFrames?: number;
  frameWidth?: number;
  analyze(input: AiInput): Promise<AiOutput>;
}

/**
 * Parse a model's JSON answer. Small open models sometimes wrap JSON in code fences
 * or add a sentence around it, and may leave optional fields out.
 */
export function parseModelJson(text: string): AiOutput {
  let t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The AI model did not return JSON");
  t = t.slice(start, end + 1);
  const raw = JSON.parse(t) as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return aiOutputSchema.parse({
    summary: str(raw.summary) || str(raw.description) || "No summary provided",
    titles: arr(raw.titles),
    captions: arr(raw.captions),
    hashtags: arr(raw.hashtags),
    description: str(raw.description),
    platform: typeof raw.platform === "object" && raw.platform ? raw.platform : undefined,
  });
}

/** JSON Schema used for structured output (kept simple for broad provider support). */
export const AI_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "titles", "captions", "hashtags", "description", "platform"],
  properties: {
    summary: { type: "string", description: "Factual description of what is visible/audible in the video" },
    titles: { type: "array", items: { type: "string" }, description: "Exactly 5 distinct title suggestions" },
    captions: { type: "array", items: { type: "string" }, description: "Exactly 3 distinct caption suggestions, without hashtags" },
    hashtags: { type: "array", items: { type: "string" }, description: "5-12 relevant hashtags" },
    description: { type: "string", description: "Short neutral description, 1-3 sentences" },
    platform: {
      type: "object",
      additionalProperties: false,
      required: ["youtube", "tiktok", "instagram", "facebook", "x"],
      properties: {
        youtube: {
          type: "object",
          additionalProperties: false,
          required: ["title", "description"],
          properties: { title: { type: "string" }, description: { type: "string" } },
        },
        tiktok: { type: "object", additionalProperties: false, required: ["caption"], properties: { caption: { type: "string" } } },
        instagram: { type: "object", additionalProperties: false, required: ["caption"], properties: { caption: { type: "string" } } },
        facebook: { type: "object", additionalProperties: false, required: ["caption"], properties: { caption: { type: "string" } } },
        x: { type: "object", additionalProperties: false, required: ["text"], properties: { text: { type: "string" } } },
      },
    },
  },
} as const;

export const SYSTEM_PROMPT = `You write titles, captions and hashtags for short social videos.
Rules you must follow:
- Describe only what is actually shown or heard in the provided video/frames. Never invent people, places, brands, results or events you cannot see.
- If something is uncertain, use neutral wording instead of guessing.
- No clickbait, no exaggerated or misleading claims, no "you won't believe", no fake urgency, no engagement bait ("like and share", "tag friends", "follow for follow").
- Titles: 5 clearly different options, each under 90 characters, natural sentence case.
- Captions: 3 clearly different options, 1-3 sentences each, no hashtags inside captions.
- Hashtags: 5-12, each directly relevant to the visible content, no generic spam tags like #fyp #viral #explore.
- Platform texts must respect limits: YouTube title <= 100 chars; X text <= 230 characters (leave room for hashtags).
- Write in the language spoken or shown in the video; default to English if unclear.`;

export function buildUserPrompt(i: AiInput): string {
  return [
    `Video file: ${i.filename}`,
    `Duration: ${i.durationSec.toFixed(1)} seconds, resolution ${i.width}x${i.height} (${i.width < i.height ? "vertical" : i.width === i.height ? "square" : "horizontal"}).`,
    i.framePaths.length ? `Frames are sampled at: ${i.framePaths.map((f) => `${f.atSec.toFixed(1)}s`).join(", ")}.` : "",
    i.userNotes ? `Notes from the creator (trusted context about the video): ${i.userNotes}` : "",
    i.avoid.length ? `Do not repeat or closely paraphrase these previous titles:\n${i.avoid.map((t) => `- ${t}`).join("\n")}` : "",
    "Produce the JSON response.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Enforce counts, lengths, uniqueness and hashtag hygiene regardless of what the model returned. */
export function normalizeOutput(o: AiOutput): AiOutput {
  const uniq = (arr: string[]) => {
    const seen = new Set<string>();
    return arr.map((s) => s.trim()).filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
  };
  const spam = new Set(["#fyp", "#foryou", "#foryoupage", "#viral", "#explore", "#explorepage", "#trending", "#follow", "#like4like", "#f4f"]);
  const hashtags = uniq(o.hashtags.map((h) => normalizeHashtag(h) ?? "").filter(Boolean)).filter((h) => !spam.has(h.toLowerCase())).slice(0, 12);
  return {
    summary: o.summary.trim().slice(0, 2000),
    titles: uniq(o.titles).map((t) => t.slice(0, 100)).slice(0, 5),
    captions: uniq(o.captions.map((c) => c.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "").trim())).slice(0, 3),
    hashtags,
    description: o.description.trim().slice(0, 5000),
    platform: o.platform,
  };
}
