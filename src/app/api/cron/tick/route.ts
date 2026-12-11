import type { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { json } from "@/lib/http";
import { safeEqual } from "@/lib/crypto";
import { runWorkerTick } from "@/worker/tick";

export const runtime = "nodejs";
export const maxDuration = 300;
const schedules = {};

/**
 * Optional: lets an external scheduler (cron service, GitHub Actions) drive the
 * worker when no always-on worker process is available. Protected by CRON_SECRET.
 * Long video uploads may exceed serverless time limits, so a dedicated worker
 * process is the recommended setup.
 */
export async function POST(req: NextRequest) {
  const secret = env().CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return json({ error: "unauthorized" }, { status: 401 });
  const result = await runWorkerTick(`cron-${process.pid}`, schedules, { budgetMs: 240_000 });
  return json({ ok: true, ...result });
}
