# What it costs to run

Prices checked in December 2026. Providers change free tiers. Check the linked pricing pages before you commit, and set billing alerts wherever you enter a card.

## Recommended setup (Option A in DEPLOYMENT.md)

| Component | Provider & plan | Monthly cost | Free-tier limits / notes |
|---|---|---|---|
| Hosting (web + worker) | Render web service, **Starter** | **$7** | 512 MB RAM, 0.5 CPU, always on. Render's Free plan spins down after 15 min idle, which would stop the worker, so it isn't used. [render.com/pricing](https://render.com/pricing) |
| Database | **Supabase Free** | $0 | 500 MB database, 5 GB egress, 2 projects; free projects pause after a week of *inactivity* (the worker keeps it active). No backups/PITR. Pro is $25/mo. [supabase.com/pricing](https://supabase.com/pricing) |
| Video storage | **Cloudflare R2** | $0 → small | Free each month: 10 GB-month storage, 1M Class A (writes), 10M Class B (reads) operations. **Egress is free.** Beyond that: $0.015/GB-month. 100 GB of videos ≈ $1.35/mo. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) |
| Email | Brevo or Resend free | $0 | Roughly 300/day (Brevo) or 3,000/month (Resend) on free plans |
| Domain (optional) | any registrar | ~$1/mo | `*.onrender.com` is free and permanent |
| **Total fixed** | | **≈ $7/month** | plus AI and X usage below |

**$0 alternative:** an Oracle Cloud *Always Free* VM running `deploy/docker-compose.yml` (Postgres + app + Caddy on one machine). No fixed cost, but Oracle requires a card at sign-up, may reclaim idle free instances, and you handle backups and OS updates yourself. Neon's free Postgres isn't recommended here: its 100 compute-hours/month allowance runs out because the worker keeps the database busy around the clock ([Neon free plan](https://neon.com/docs/introduction/free-plan)).

## Usage-based costs

| Item | Cost | Notes |
|---|---|---|
| AI (Anthropic, default `claude-opus-5-5`) | $4 per 1M input tokens, $20 per 1M output | One analysis sends 8 frames plus a prompt and returns about 1–2k tokens. Expect roughly **$0.05–0.10 per analysis** at the default `AI_EFFORT=low`. Set `AI_MODEL` to a cheaper model (e.g. `claude-haiku-5-5`, $0.10/$0.50 per 1M) if cost matters more than quality. `AI_DAILY_LIMIT_PER_USER` caps spend per user |
| AI (Google Gemini, `gemini-2.5-flash`) | low per-call cost; free tier in Google AI Studio | Free-tier requests have rate limits, and Google may use free-tier data to improve its products. Use a paid key for user content |
| AI off (`AI_PROVIDER=none`) | $0 | Users write their own text |
| YouTube Data API | $0 | Quota-limited (≈100 uploads/day per project); more quota via audit, no fee |
| Meta Graph API (Facebook, Instagram) | $0 | App Review + Business Verification required for public use |
| TikTok Content Posting API | $0 | Audit required for public posts |
| X API | **pay-per-use** ≈ $0.015 per post (more with links); metric reads also cost credits | Prepaid credits on the X developer console. 300 posts/month ≈ $4.50. [X pricing](https://docs.x.com/x-api/getting-started/pricing) |

## Example monthly bills

| Scenario | Estimate |
|---|---|
| Solo creator: 60 videos/month, 4 platforms (no X), AI on each video | $7 Render + ~$5 AI + $0 storage (under 10 GB) ≈ **$12** |
| Same plus X for every video | ≈ **$13** |
| Small team: 400 videos/month, 5 platforms, 150 GB stored | $7–25 hosting (bigger instance advisable) + ~$30 AI + ~$2 R2 + ~$6 X + maybe Supabase Pro $25 ≈ **$70–90** |

When you outgrow the free database (500 MB is a lot of metadata: video files aren't stored in it), move to Supabase Pro or any managed Postgres. Only `DATABASE_URL` changes.
