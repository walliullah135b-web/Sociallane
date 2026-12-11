import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { badRequest, notFound } from "@/lib/errors";
import { getFreshAccessToken } from "@/lib/services/accounts";
import { tiktokCreatorInfo } from "@/lib/platforms/tiktok";
import { PublishError } from "@/lib/publishing/errors";

/** TikTok requires showing the creator's current nickname and privacy options in the composer. */
export const GET = handler<{ id: string }>(async (_req, { id }) => {
  const { user } = await requireUser();
  const acc = await prisma.socialAccount.findFirst({ where: { id, userId: user.id, status: "ACTIVE" } });
  if (!acc) throw notFound("Account not found");
  if (acc.platform !== "TIKTOK") throw badRequest("Only TikTok accounts have creator info");
  try {
    const { token } = await getFreshAccessToken(acc.id);
    const info = await tiktokCreatorInfo(token);
    await prisma.socialAccount.update({ where: { id }, data: { meta: { ...((acc.meta as object) ?? {}), maxDurationSec: info.max_video_post_duration_sec } } });
    return { info };
  } catch (err) {
    if (err instanceof PublishError) throw badRequest(err.message);
    throw err;
  }
});
