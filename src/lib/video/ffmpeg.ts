import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);
const FFMPEG = () => process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = () => process.env.FFPROBE_PATH || "ffprobe";

export interface ProbeResult {
  durationSec: number;
  width: number;
  height: number;
  fps: number | null;
  videoCodec: string;
  audioCodec: string | null;
  formatName: string;
}

/** Inspect a file with ffprobe. Throws if it is not a decodable video. */
export async function probe(file: string): Promise<ProbeResult> {
  const { stdout } = await run(FFPROBE(), ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], {
    timeout: 120_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  const data = JSON.parse(stdout);
  const v = (data.streams ?? []).find((s: any) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
  const a = (data.streams ?? []).find((s: any) => s.codec_type === "audio");
  if (!v) throw new Error("The file does not contain a video stream");
  const duration = Number(data.format?.duration ?? v.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Could not determine the video duration");
  let width = Number(v.width);
  let height = Number(v.height);
  // Phone videos are often stored landscape with a rotation flag.
  const rotation = Math.abs(Number(v.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0));
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  const [n, d] = String(v.avg_frame_rate ?? v.r_frame_rate ?? "0/1").split("/").map(Number);
  return {
    durationSec: duration,
    width,
    height,
    fps: d ? n / d : null,
    videoCodec: v.codec_name,
    audioCodec: a?.codec_name ?? null,
    formatName: String(data.format?.format_name ?? ""),
  };
}

export async function extractFrame(file: string, atSec: number, out: string, width = 640) {
  await run(FFMPEG(), ["-y", "-v", "error", "-ss", atSec.toFixed(2), "-i", file, "-frames:v", "1", "-vf", `scale='min(${width},iw)':-2`, "-q:v", "4", out], {
    timeout: 120_000,
  });
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
