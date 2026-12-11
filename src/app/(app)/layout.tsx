import { pageUser } from "@/lib/auth/page";
import { AppShell, type ShellUser } from "@/components/shell";
import { UserProvider } from "@/components/user-context";
import { VerifyGate } from "@/components/verify-gate";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await pageUser();
  const user: ShellUser = {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    timezone: u.timezone,
    emailVerifiedAt: u.emailVerifiedAt?.toISOString() ?? null,
    approvalMode: u.approvalMode,
    publishingPaused: u.publishingPaused,
  };
  return (
    <UserProvider user={user}>
      <AppShell user={user}>{user.emailVerifiedAt ? children : <VerifyGate email={user.email} />}</AppShell>
    </UserProvider>
  );
}
