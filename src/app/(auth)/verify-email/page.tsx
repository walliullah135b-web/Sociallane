import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";
import { Alert } from "@/components/ui";

export const metadata = { title: "Verify email" };

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <AuthFrame title="Email verification" footer={<Link href="/login" className="link">Go to log in</Link>}>
      {error ? (
        <Alert tone="red" title="This link is invalid or has expired">Log in and use "Resend email" to get a fresh verification link.</Alert>
      ) : (
        <Alert tone="blue">Open the link we emailed you to verify your address.</Alert>
      )}
    </AuthFrame>
  );
}
