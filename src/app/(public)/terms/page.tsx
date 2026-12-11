import { PublicFrame, Prose } from "@/components/public-frame";

export const metadata = { title: "Terms of Service" };

export default function Page() {
  return (
    <PublicFrame>
      <Prose title="Terms of Service" updated="11 December 2026">
        <p>By creating an account you agree to these terms.</p>
        <h2>Your content</h2>
        <p>You keep all rights to what you upload. You give us permission to store it, process it to generate suggestions you request, and send it to the platforms you choose, solely to provide the service. You are responsible for having the rights to everything you publish, including music, and for following each platform's rules and community guidelines.</p>
        <h2>Acceptable use</h2>
        <ul>
          <li>No spam, misleading content, impersonation, or attempts to manipulate platform algorithms or engagement.</li>
          <li>No content that is illegal or infringes others' rights.</li>
          <li>No attempts to access other users' data or to bypass rate limits and security controls.</li>
        </ul>
        <h2>Third-party platforms</h2>
        <p>Publishing depends on YouTube, Facebook, Instagram, TikTok and X and their APIs, quotas and review processes. They may change or limit access at any time, and some (such as X's API) charge the operator per use. By connecting YouTube you also agree to the YouTube Terms of Service.</p>
        <h2>No guarantees</h2>
        <p>We work hard to publish reliably and never report a post as published without confirmation from the platform, but the service is provided "as is" and we can't guarantee that every post will be published at the exact time scheduled.</p>
        <h2>Termination</h2>
        <p>You can delete your account at any time. We may suspend accounts that break these terms.</p>
      </Prose>
    </PublicFrame>
  );
}
