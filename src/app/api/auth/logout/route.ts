import { handler } from "@/lib/http";
import { destroySession, getSessionUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";

export const POST = handler(async () => {
  const s = await getSessionUser();
  await destroySession();
  if (s) await audit("auth.logout", { userId: s.user.id });
  return { ok: true };
});
