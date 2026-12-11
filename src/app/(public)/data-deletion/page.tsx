import { PublicFrame, Prose } from "@/components/public-frame";

export const metadata = { title: "Data deletion" };

export default function Page() {
  return (
    <PublicFrame>
      <Prose title="Data deletion instructions" updated="11 December 2026">
        <p>You can remove your data from SocialLane yourself at any time:</p>
        <h2>Disconnect one platform</h2>
        <p>Go to <strong>Connected Accounts</strong> and click <strong>Disconnect</strong>. We revoke the access token where the platform supports revocation, delete the stored tokens and cancel upcoming posts for that account. You can also remove SocialLane from the platform's own settings (for Facebook/Instagram: Settings → Apps and Websites).</p>
        <h2>Delete everything</h2>
        <p>Go to <strong>Settings → Delete account</strong> and confirm with your password. Your profile, videos, files, schedules, connected-account tokens and history are deleted immediately. Content already published on other platforms stays there and must be deleted on that platform.</p>
        <h2>Can't sign in?</h2>
        <p>Contact the operator of this instance from the email address on your account and ask for deletion; we will confirm once it is done.</p>
      </Prose>
    </PublicFrame>
  );
}
