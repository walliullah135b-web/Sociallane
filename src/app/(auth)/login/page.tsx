import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/auth-frame";
import { LoginForm } from "@/components/auth-forms";
import { getSessionUser } from "@/lib/auth/session";

export const metadata = { title: "Log in" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (await getSessionUser()) redirect("/dashboard");
  const notice = sp.reset ? "Password updated. Log in with your new password." : undefined;
  return (
    <AuthFrame title="Welcome back" subtitle="Log in to manage your publishing schedule." footer={<>New here? <Link href="/register" className="link">Create an account</Link></>}>
      <LoginForm next={sp.next} notice={notice} />
    </AuthFrame>
  );
}
