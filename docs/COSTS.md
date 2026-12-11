# What it costs to run

**Default: $0 upfront, $0 per month.** The recommended setup is described in [FREE_ARCHITECTURE.md](FREE_ARCHITECTURE.md). It runs everything on one Oracle Cloud *Always Free* VM, with code on GitHub and optional DNS on Cloudflare's free plan. Nothing in the default configuration can create a charge.

Facts checked December 2026. Free tiers change; Oracle reduced its Always Free Arm allowance in 2026.

| Component | $0 choice | Free-tier limit | Could it ever bill you? |
|---|---|---|---|
| Server (web + worker + database + videos) | Oracle Cloud Always Free, Ampere A1 VM | 2 OCPU, 12 GB RAM, 200 GB block storage, 10 TB/month egress | Only if you upgrade the account to Pay As You Go **and** create paid resources. Don't upgrade |
| Source code | GitHub Free | Unlimited repos | No |
| CI + uptime check | GitHub Actions | 2,000 min/month on private repos (public: free) | Only if you raise the spending limit above $0 |
| DNS | Cloudflare Free ("DNS only") or DuckDNS | — | No |
| HTTPS | Let's Encrypt via Caddy | — | No |
| Email | Brevo Free (~300/day) or Gmail SMTP with an app password | Daily send limits | No (free plans don't bill) |
| AI | Off, or a local model with Ollama | CPU time on your VM | No |
| Domain name | Optional: a free DuckDNS subdomain works | — | Only if you buy a domain |

## Opt-in services that cost money (all off by default)

| Item | Switch | Cost |
|---|---|---|
| X automatic posting | `X_ENABLE_PAID_API=true` + X credentials | Pay-per-use, about $0.015 per post (more with links); X's API free tier is closed to new developers. The free alternative is "Share on X manually" |
| Hosted AI with your own key | `AI_PROVIDER=openai\|anthropic\|gemini` + key | That provider's prices. Some have free allowances with rate limits and different data-use terms |
| S3/R2 object storage | `STORAGE_DRIVER=s3` | Cloudflare R2 needs a payment method and bills automatically beyond 10 GB, so it isn't used in the $0 setup |
| Other platform APIs | — | YouTube, Meta (Facebook/Instagram) and TikTok publishing APIs have **no fees**. They have quotas and review processes ([PLATFORMS.md](PLATFORMS.md)) |

## What "free" does not cover

- **Your time:** OS updates are automatic, but you'll occasionally restart the VM, check backups and renew platform app reviews.
- **Risk:** a free server has no SLA. Oracle can reclaim idle instances or close accounts. Keep the off-site backup and the offline `.env` copy described in [FREE_ARCHITECTURE.md §6](FREE_ARCHITECTURE.md#6-if-oracle-suspends-reclaims-or-deletes-the-server).
- **If you self-host at home instead:** electricity (a few watts).
