import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";
import { ForgotForm } from "@/components/auth-forms";

export const metadata = { title: "Reset password" };

export default function Page() {
  return (
    <AuthFrame title="Reset your password" subtitle="We'll email you a single-use link." footer={<Link href="/login" className="link">Back to log in</Link>}>
      <ForgotForm />
    </AuthFrame>
  );
}
