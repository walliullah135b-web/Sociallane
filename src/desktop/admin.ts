/**
 * Local maintenance commands, run by the SocialLane app with the service's environment.
 *   reset-password   new password on stdin (never on the command line, where other
 *                    programs could see it); signs out every session
 *   account          prints the email of this app's account
 *   upcoming         counts posts due in the next 24 hours (asked before quitting)
 */
import { prisma } from "../lib/db";
import { hashPassword, passwordSchema } from "../lib/auth/password";

async function readStdin() {
  let s = "";
  for await (const chunk of process.stdin) s += chunk;
  return s.replace(/\r?\n$/, "");
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === "account") {
    const u = await prisma.user.findFirst({ orderBy: { createdAt: "asc" }, select: { email: true } });
    console.log(JSON.stringify({ email: u?.email ?? null }));
    return;
  }
  if (cmd === "upcoming") {
    const now = Date.now();
    const count = await prisma.post.count({
      where: { status: { in: ["SCHEDULED", "AWAITING_APPROVAL", "PROCESSING", "PUBLISHING"] }, scheduledAt: { gte: new Date(now - 3600_000), lte: new Date(now + 24 * 3600_000) } },
    });
    console.log(JSON.stringify({ count }));
    return;
  }
  if (cmd === "reset-password") {
    const parsed = passwordSchema.safeParse(await readStdin());
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid password");
    const users = await prisma.user.findMany({ select: { id: true, email: true } });
    if (users.length !== 1) throw new Error(users.length ? "More than one account exists; reset is only for the single desktop account" : "No account has been created yet");
    const passwordHash = await hashPassword(parsed.data);
    await prisma.$transaction([
      prisma.user.update({ where: { id: users[0].id }, data: { passwordHash } }),
      prisma.session.deleteMany({ where: { userId: users[0].id } }),
    ]);
    console.log(JSON.stringify({ ok: true, email: users[0].email }));
    return;
  }
  throw new Error(`Unknown command ${cmd ?? ""}`);
}

main()
  .catch((err) => {
    console.error((err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
