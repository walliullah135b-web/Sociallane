import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PublicFrame } from "@/components/public-frame";
import { PlatformIcon, PLATFORM_ORDER } from "@/components/platform";

const features = [
  { t: "Official APIs only", d: "Every connection uses the platform's own OAuth and publishing API. No scraping, no browser bots, no password sharing." },
  { t: "Honest AI suggestions", d: "Titles, captions and hashtags written from what's actually in your video, with no clickbait, and nothing goes out until you approve it." },
  { t: "A month of posts in minutes", d: "Spread a batch of videos across the next 30 days with per-platform times, in your own timezone." },
  { t: "A queue that doesn't lose posts", d: "A server-side worker publishes on schedule, survives restarts, retries temporary errors, and only marks a post published when the platform confirms it." },
  { t: "Account safety built in", d: "Daily and weekly limits, minimum gaps between posts, duplicate detection and automatic pausing after repeated failures." },
  { t: "Your data stays yours", d: "Tokens are encrypted at rest, your library is private to you, and you can export or delete everything at any time." },
];

export const dynamic = "force-dynamic";

export default async function Landing() {
  // Mac app: no marketing page. Go to the dashboard, sign-in, or first-run account setup.
  if (process.env.SOCIALLANE_DESKTOP === "1") {
    if (await getSessionUser()) redirect("/dashboard");
    redirect((await prisma.user.count()) ? "/login" : "/register");
  }
  return (
    <PublicFrame>
      <section className="mx-auto max-w-6xl px-5 pb-16 pt-16 sm:pt-24">
        <div className="max-w-3xl">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium dark:border-slate-800 dark:bg-slate-900">
            {PLATFORM_ORDER.map((p) => <PlatformIcon key={p} platform={p} className="h-3.5 w-3.5" />)}
            <span className="muted">YouTube · Facebook · Instagram · TikTok · X</span>
          </p>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Upload once. Publish everywhere, on your schedule.</h1>
          <p className="mt-5 text-lg muted">SocialLane schedules your short-form videos to every major platform through their official APIs, writes honest titles and captions from your footage, and keeps your accounts safe with sensible posting limits.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/register" className="rounded-lg bg-brand-600 px-5 py-2.5 font-medium text-white hover:bg-brand-700">Create a free account</Link>
            <Link href="/login" className="rounded-lg border border-slate-300 px-5 py-2.5 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900">Log in</Link>
          </div>
        </div>
      </section>
      <section className="border-t border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-slate-900/50">
        <div className="mx-auto grid max-w-6xl gap-6 px-5 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div key={f.t} className="card p-5">
              <h2 className="font-semibold">{f.t}</h2>
              <p className="mt-2 text-sm muted">{f.d}</p>
            </div>
          ))}
        </div>
      </section>
    </PublicFrame>
  );
}
