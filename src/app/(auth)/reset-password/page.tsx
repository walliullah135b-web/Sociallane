import { AuthFrame } from "@/components/auth-frame";
import { ResetForm } from "@/components/auth-forms";

export const metadata = { title: "Choose a new password", referrer: "no-referrer" };

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <AuthFrame title="Choose a new password">
      <ResetForm token={token ?? ""} />
    </AuthFrame>
  );
}
