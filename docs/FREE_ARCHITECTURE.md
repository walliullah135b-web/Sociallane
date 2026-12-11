# Running SocialLane for $0

This is the recommended way to run SocialLane: on **one Oracle Cloud "Always Free" virtual machine**. The code lives on GitHub (free) and DNS can sit on Cloudflare (free, "DNS only"). No component on this page has a monthly fee, and none of them is a time-limited trial.

> **Facts were checked in December 2026.** Free tiers change, and Oracle cut its Always Free Arm allowance in 2026. Before relying on any number below, check it on the provider's page. Where a figure is unverified or an estimate, this page says so.

## 1. Architecture

```
                 GitHub (free)          Cloudflare DNS (free, "DNS only" / grey cloud)
                 source code                         │  A record → VM public IP
                      │ git pull                     ▼
┌──────────────── Oracle Cloud Always Free VM (Ubuntu, Ampere A1 ARM64) ─────────────────┐
│  Caddy  :80/:443   automatic HTTPS (Let's Encrypt, free)                               │
│     │                                                                                  │
│  app container     Next.js website + API     ─┐ same image, started by start-all.mjs   │
│                    publishing worker (24/7)  ─┘ restarted by Docker if it ever exits   │
│     │                                                                                  │
│  Postgres 16       users, posts, queue, encrypted tokens   (not reachable from outside)│
│  /app/storage      uploaded videos + thumbnails on the VM's block volume               │
│  Ollama (optional) free open-weights vision model for AI titles/captions               │
│  systemd timer     nightly pg_dump → /var/backups (+ optional encrypted off-site copy) │
└────────────────────────────────────────────────────────────────────────────────────────┘
        │ official APIs only (OAuth 2.0): YouTube, Facebook, Instagram, TikTok
        ▼ X: manual share via X's own compose window (its API is paid, so it is off by default)
```

| Need | $0 choice | Why not the alternatives |
|---|---|---|
| Website + API, 24/7 | Next.js on the VM, behind Caddy | Free PaaS plans (e.g. Render Free) sleep when idle, which also stops the worker |
| Background worker / scheduler | Built into the same container. It polls the Postgres queue every 15 s | No external cron is needed, and nothing depends on someone having the site open |
| Database | Postgres 16 in Docker on the VM | Hosted free Postgres either pauses (Supabase Free after a week of inactivity) or runs out of compute hours because the worker polls around the clock (Neon) |
| Video storage | VM disk, with quotas, a disk-space guard and retention | Cloudflare R2 needs a payment method and bills overage automatically, which breaks the "no surprise charges" rule |
| HTTPS | Caddy + Let's Encrypt | Free and renews automatically |
| AI titles/captions | Off, or a local model through Ollama | Paid AI APIs are optional and off by default |
| Email (verification, alerts) | A free SMTP plan, e.g. Brevo Free (~300 emails/day) or your own Gmail with an app password | |
| Monitoring | Admin page + `/api/health?strict=1` + optional hourly GitHub Actions check | |
| Backups | Nightly `pg_dump`, optionally gpg-encrypted and copied off-site with rclone to storage you already have free (e.g. Google Drive's free 15 GB) | |

## 2. Exact free-tier limits

### Oracle Cloud Always Free (Ampere A1)
- **Compute: now 2 OCPU and 12 GB RAM in total.** This is the reduced allowance: 1,500 OCPU-hours and 9,000 GB-hours per month. Until mid-2026 it was 4 OCPU / 24 GB. Reports put the change at mid-2026 and say some existing instances above the new limit were stopped. It can be one VM or split across up to 4. **Use one VM with 2 OCPU / 12 GB.** If your account still shows 4 / 24, everything below just gets faster.
- **Block storage: 200 GB in total**, shared by boot and block volumes, plus 5 volume backups. Each boot volume is at least ~47 GB. **Create the VM with a single boot volume of about 150 to 200 GB.**
- **Outbound data: 10 TB/month** free, as listed on Oracle's free-tier and networking pricing pages. Inbound traffic is free.
- **Also available:** 2 AMD micro VMs (1/8 OCPU, 1 GB each), which are too small for this app.
- **Sign-up needs a credit card** for identity checks. An account that stays on the **Free Tier** (not upgraded to Pay As You Go) cannot run paid resources; when the 30-day trial credit ends, paid resources stop and Always Free ones keep running. **Never click "Upgrade"** if you want a hard $0 guarantee.
- **Idle reclamation (see §5):** Oracle may reclaim Always Free instances it considers idle. Oracle's current wording uses 95th-percentile CPU below 20% over 7 days. Older versions of the page also listed network and (for A1) memory thresholds, all of which had to be met.
- **Capacity:** A1 capacity in popular regions is often exhausted ("Out of host capacity"). You can only use your **home region**, which is chosen at sign-up and cannot be changed. Retrying at a different time of day usually works eventually.

### Cloudflare (free plan, DNS only)
- DNS hosting is free. Keep the record **grey-cloud ("DNS only")**:
  - Cloudflare's proxy has a 100 MB request-body limit on the free plan.
  - Its terms don't allow the free CDN to serve mostly video or large files unless you use its paid products.
- Cloudflare doesn't sell free domain names. Either use a domain you already own, or a **free subdomain** such as DuckDNS (`yourname.duckdns.org`; free dynamic DNS that works with Let's Encrypt). DuckDNS has had DNS outages, though, and Meta/TikTok app review may expect a domain you control.

### GitHub
- Private and public repositories are free.
- The optional uptime workflow runs hourly. That is about 720 billed minutes a month on a private repo, inside the 2,000 free minutes of GitHub Free. GitHub doesn't bill past the free minutes unless you raise the spending limit above its default of $0.
- In public repos, scheduled workflows are disabled after 60 days without repository activity.

## 3. Storage and bandwidth

| | Default | Setting |
|---|---|---|
| Usable disk for videos | ≈ 150–170 GB on a 200 GB boot volume (OS + Docker images ≈ 15 GB, AI model ≈ 4 GB, reserve 4 GB) | VM size |
| Free-space reserve: uploads are refused below it, so Postgres never runs out of disk | 4 GB | `MIN_FREE_DISK_MB` |
| Per-user storage quota | 10 GB | `USER_STORAGE_QUOTA_MB` |
| Server-wide video cap (optional) | none | `STORAGE_TOTAL_LIMIT_GB` |
| Max upload size | 1 GB (set by `setup-vm.sh`) | `MAX_UPLOAD_MB` |
| Upload chunk size: each HTTP request stays small and resumable | 32 MB | `LOCAL_UPLOAD_PART_MB` |
| Retention: a video file is deleted N days after all its posts finished, while post history and analytics stay | 30 days | `VIDEO_RETENTION_DAYS` (0 = keep forever) |
| Abandoned uploads, partial chunks, temp files | deleted after 24–48 h | automatic |

**Rough capacity.** A 1-minute 1080p phone video is typically 50–200 MB, so 150 GB holds roughly 750–3,000 such videos at once. With 30-day retention, steady use of a few hundred videos a month fits comfortably.

**Bandwidth.** Each publish uploads the video once per platform. Instagram and Facebook fetch it from a signed URL, which also counts as outbound traffic. A 200 MB video sent to 4 platforms is about 0.8 GB, so 10 TB covers well over 10,000 such publishes a month. Uploads from users are inbound and free.

**Not backed up off-site:** video files. They are too large for free off-site storage. The database (posts, schedules, encrypted tokens, analytics) is backed up nightly. If the VM's disk is lost, already-published posts are unaffected, but videos for posts that haven't gone out yet must be uploaded again.

## 4. Video-processing capacity

SocialLane **does not re-encode videos**, which keeps CPU needs low. Per upload it runs:
- `ffprobe` for metadata, which takes seconds;
- a SHA-256 hash, which is I/O-bound at roughly a few seconds per GB;
- one thumbnail frame, which takes about a second.

The worker reads files straight from disk, without copying them.

| Task | Estimate on 2 OCPU / 12 GB | Notes |
|---|---|---|
| Processing an upload | seconds to ~1 min per GB | Hundreds of videos a day is fine |
| Publishing | limited by the network and each platform's API, not the CPU | 2 publishes in parallel by default (`WORKER_CONCURRENCY`), each streaming from disk |
| Local AI analysis (Ollama `gemma3:4b`, 4 frames at 512 px) | **estimate, not measured: ~1–5 minutes per video** | Runs one at a time in the background queue, so roughly 12–60 videos an hour at most. The model needs ~4–5 GB RAM while loaded and unloads after 15 idle minutes. |

These are estimates; I couldn't benchmark an Ampere A1 from here. Run one analysis after setup and check the time in the logs.

## 5. Reliability risks (honest list)

| Risk | Likelihood | Effect | Mitigation built in / recommended |
|---|---|---|---|
| **Idle reclamation** of the VM | Medium for a quiet instance. The app's own CPU use is usually far below 20%, but memory use with the AI model loaded may count against "idle" | Instance stopped; scheduled posts don't go out while it's down | Watch for Oracle's warning emails; restart the instance; uptime check alerts you. *Don't* run fake CPU load: it's against the spirit of the terms. The official way to exempt an account is upgrading to Pay As You Go, which **removes the hard $0 guarantee**, so it is your decision, not a default |
| **Account suspended or terminated** by Oracle (users report this happening, sometimes without a clear reason) | Low but real | Everything on Oracle is gone | Off-site encrypted DB backups + an offline copy of `.env`; restore anywhere in under an hour (§6) |
| **Free tier reduced again** (it happened in 2026) | Possible | Fewer cores/RAM; Oracle may stop over-limit instances | The app runs in 1 OCPU / 6 GB without the AI model; AI is optional |
| **Single server**: no redundancy, OS reboots, disk failure | Certain to happen occasionally | Minutes to hours of downtime | Docker restarts everything on boot. Posts that became due while it was down are published when it's back, if they're less than `MISSED_GRACE_HOURS` (6 h) late; otherwise they're marked missed and you're notified (never silently dropped) |
| Disk fills up | Low with defaults | Uploads refused | Reserve + quotas + retention + admin warning at 2× reserve |
| A1 capacity unavailable when creating the VM | Common in busy regions | Can't create the VM yet | Retry; or use an alternative (§7) |
| Let's Encrypt / DuckDNS outage | Rare | Certificate renewal or DNS delayed | Certificates last 90 days and renew 30 days early |
| Platform-side requirements | Certain | TikTok: unaudited apps can only post privately; Meta needs app review for public use | Not a cost issue: see PLATFORMS.md |

## 6. If Oracle suspends, reclaims or deletes the server

1. **Instance stopped (idle reclamation or maintenance):** start it again in the Oracle console. The disk, database and videos are still there. The worker resumes, catches up on posts that are less than 6 hours late, and marks older ones missed with a notification.
2. **Instance or account deleted:** nothing on Oracle can be recovered. Your recovery kit:
   - the **GitHub repo**;
   - an **offline copy of `.env`**. Its `TOKEN_ENCRYPTION_KEY` is required to decrypt platform tokens in a backup. Without it, users simply reconnect their accounts;
   - the latest **off-site database backup** (rclone).

   Then:
   - Create any Linux machine (§7) and run `deploy/setup-vm.sh`, after putting the saved `.env` back first.
   - Run `deploy/restore.sh <backup>`.
   - Point DNS at the new IP.
   - Users re-upload videos for unpublished posts. Each of those posts shows that its file is missing instead of failing silently.
3. **Free tier ends or changes terms:** the same steps move you to another free or paid host. Nothing in SocialLane is tied to Oracle.

## 7. If Oracle Always Free isn't available to you

| Option | Cost | Verdict |
|---|---|---|
| **A computer you already own** (old laptop, mini-PC, Raspberry Pi 5 8 GB) running the same `deploy/docker-compose.yml` | $0 in fees, but electricity (a Pi uses ~5–10 W) | **Best fallback.** You need inbound ports 80/443: router port-forwarding + DuckDNS. If your ISP uses CGNAT (common on mobile/fiber in Pakistan), you would need a tunnel; Cloudflare Tunnel is free but proxied, so the 100 MB limit and video-serving terms apply. Chunked uploads stay under the limit; serving videos to Instagram/Facebook through it is the grey area. |
| Google Cloud e2-micro (Always Free) | $0 within limits | **Not recommended.** 1 GB RAM is too small for this stack. Free egress is ~1 GB/month (video publishing exceeds it). A billing account is required, and usage beyond free limits is charged automatically. |
| AWS / Azure free tiers | — | Excluded: their compute is a 12-month (or credit-based) trial, not permanent. |
| Render / Koyeb / similar free PaaS | — | Excluded: they sleep when idle (stopping the worker) and have no persistent disk for videos. |

## 8. Local AI

- AI is **off by default** (`AI_PROVIDER=none`). Titles and captions are then written by hand, and everything else works.
- To use a free model on the VM:
  ```bash
  docker compose -f deploy/docker-compose.yml --profile ai up -d
  docker compose -f deploy/docker-compose.yml exec ollama ollama pull gemma3:4b   # ~3.3 GB download
  # in .env:  AI_PROVIDER=ollama   AI_MODEL=gemma3:4b   then:
  docker compose -f deploy/docker-compose.yml up -d app
  ```
- **Model options.** `gemma3:4b` is the default because it is small and accepts images. It's released under Google's Gemma Terms of Use: free to use, including commercially, but not an OSI open-source licence. Other Ollama vision models, such as the Qwen-VL family, also work; check each model's licence on its page.
- **How it works.** The AI looks at a few still frames and the file's metadata, not the audio. Suggestions are never published automatically: you pick and approve them.
- **Optional, your own key.** `AI_PROVIDER=openai` with `OPENAI_BASE_URL` (and `OPENAI_API_KEY` if needed) works with any OpenAI-compatible server or provider. That provider's charges and free allowance are between you and them; SocialLane never retries a request refused for quota or billing. Anthropic and Gemini remain available the same way. Keys live only in the server's `.env`.

## 9. X (Twitter)

- **No legal free way to auto-post.** X's API free tier was closed to new developers in early 2026, according to third-party reports. Posting is now pay-per-use (around $0.015 per post, more with links).
- **Off unless you opt in.** The X integration stays off unless you set `X_ENABLE_PAID_API=true` *and* add X credentials, buy credits yourself, and accept the cost.
- **Free alternative.** Each ready video has a **"Share on X manually"** card. It downloads the video and opens X's own compose window (its official Web Intent) with your text filled in. You attach the video and press Post yourself.
  - SocialLane does not automate X's website, does not use unofficial APIs, and cannot confirm or track those posts.

## 10. Things that could cost money, and how they're avoided

| Trap | Status |
|---|---|
| Upgrading Oracle to Pay As You Go | Never done by any script. Stay on Free Tier |
| Creating extra Oracle resources beyond Always Free | Free Tier accounts can't run paid resources once the trial ends. During the 30-day trial, only create the one A1 VM |
| Cloudflare R2 / Workers paid usage | Not used |
| X API credits | Off unless `X_ENABLE_PAID_API=true` |
| Paid AI APIs | Off unless you configure a key |
| GitHub Actions overage | Spending limit defaults to $0; uptime check is hourly |
| Domain renewal | Only if you choose to buy a domain; DuckDNS is free |
