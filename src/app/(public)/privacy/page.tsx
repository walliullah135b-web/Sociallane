import { PublicFrame, Prose } from "@/components/public-frame";

export const metadata = { title: "Privacy Policy" };

export default function Page() {
  return (
    <PublicFrame>
      <Prose title="Privacy Policy" updated="11 December 2026">
        <p>This policy explains what SocialLane ("we") collects, why, and the choices you have. Whoever operates this instance of SocialLane is the data controller; contact details are at the end of this page.</p>
        <h2>What we collect</h2>
        <ul>
          <li><strong>Account data:</strong> your name, email address, a one-way (argon2id) hash of your password, timezone and settings.</li>
          <li><strong>Content you upload:</strong> videos, thumbnails, titles, captions, descriptions, hashtags and schedules.</li>
          <li><strong>Connected platform data:</strong> when you connect YouTube, Facebook, Instagram, TikTok or X, we receive OAuth access and refresh tokens and basic profile information (account ID, display name, username, avatar). Tokens are encrypted with AES-256-GCM before they are stored.</li>
          <li><strong>Publishing results:</strong> post IDs, links, status and error messages returned by each platform, and, where you request them, engagement metrics reported by the platform.</li>
          <li><strong>Security logs:</strong> IP address and user agent for sign-ins and sensitive actions, kept to protect your account.</li>
        </ul>
        <h2>How we use it</h2>
        <p>Only to provide the service you asked for: storing your videos, generating suggestions when you request them, publishing to the accounts you connected at the times you chose, showing you results, and keeping the service secure. We do not sell your data and do not use it for advertising.</p>
        <h2>AI processing</h2>
        <p>When you click "Generate", still frames (or the video, depending on the configured provider) are sent to the operator's AI provider to produce suggestions. Suggestions are never published without your approval.</p>
        <h2>Platform data</h2>
        <p>We use data from Google/YouTube, Meta, TikTok and X only to publish your content and show you its status. Our use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. YouTube uploads are also subject to the YouTube Terms of Service and the Google Privacy Policy.</p>
        <h2>Retention and deletion</h2>
        <p>You can delete videos, disconnect accounts (which revokes tokens where the platform allows it) or delete your whole account from Settings at any time. Account deletion removes your data and stored files immediately; encrypted backups roll off within 30 days. See <a className="link" href="/data-deletion">Data deletion</a>.</p>
        <h2>Your rights</h2>
        <p>You can access and export your data (Settings → Export), correct it, or delete it. Depending on where you live you may have further rights under laws such as the GDPR; contact us to exercise them.</p>
        <h2>Security</h2>
        <p>Passwords are hashed, platform tokens are encrypted, sessions use secure http-only cookies, and access to every record is limited to its owner.</p>
        <h2>Contact</h2>
        <p>Questions about privacy: contact the operator of this SocialLane instance at the support address shown in the app's emails.</p>
      </Prose>
    </PublicFrame>
  );
}
