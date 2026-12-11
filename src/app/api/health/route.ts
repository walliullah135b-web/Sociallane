import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { json } from "@/lib/http";

/**
 * Liveness/readiness for the host's health checks. Reveals no user data.
 * `?strict=1` also fails (503) when the publishing worker has stopped checking in,
 * which is what an external uptime monitor should watch.
 */
export async function GET(req: NextRequest) {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const hb = await prisma.workerHeartbeat.findFirst({ orderBy: { lastBeatAt: "desc" } });
    const workerOk = Boolean(hb && Date.now() - hb.lastBeatAt.getTime() < 5 * 60_000);
    const strict = req.nextUrl.searchParams.get("strict") === "1";
    return json(
      { ok: strict ? workerOk : true, db: "ok", worker: workerOk ? "ok" : "stale", workerLastBeatAt: hb?.lastBeatAt ?? null },
      { status: strict && !workerOk ? 503 : 200 },
    );
  } catch {
    return json({ ok: false, db: "error" }, { status: 503 });
  }
}
