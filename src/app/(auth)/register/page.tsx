import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";
import { RegisterForm } from "@/components/auth-forms";

export const metadata = { title: "Create account" };

export default function Page() {
  return (
    <AuthFrame title="Create your account" subtitle="Free to start. Connect your channels once your email is verified." footer={<>Already have an account? <Link href="/login" className="link">Log in</Link></>}>
      <RegisterForm />
    </AuthFrame>
  );
}
