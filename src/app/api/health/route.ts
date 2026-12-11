import { prisma } from "@/lib/db";
import { json } from "@/lib/http";

/** Liveness/readiness for the host's health checks. Reveals no user data. */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const hb = await prisma.workerHeartbeat.findFirst({ orderBy: { lastBeatAt: "desc" } });
    const workerOk = Boolean(hb && Date.now() - hb.lastBeatAt.getTime() < 5 * 60_000);
    return json({ ok: true, db: "ok", worker: workerOk ? "ok" : "stale", workerLastBeatAt: hb?.lastBeatAt ?? null });
  } catch {
    return json({ ok: false, db: "error" }, { status: 503 });
  }
}
