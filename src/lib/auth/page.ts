import { redirect } from "next/navigation";
import { getSessionUser, toSafeUser } from "./session";

/** For server components: returns the signed-in user or redirects to /login. */
export async function pageUser(opts: { admin?: boolean } = {}) {
  const s = await getSessionUser();
  if (!s) redirect("/login");
  if (opts.admin && s.user.role !== "ADMIN") redirect("/dashboard");
  return toSafeUser(s.user);
}
