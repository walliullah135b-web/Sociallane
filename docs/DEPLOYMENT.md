# Deployment

SocialLane runs as **one Docker image** that contains the web app, the worker and ffmpeg. It needs:

1. A host that keeps a container running 24/7. **The worker must not sleep**, so free plans that spin down when idle aren't suitable for the worker.
2. PostgreSQL.
3. Storage for videos: the server's own disk (default), served to Instagram/Facebook through short-lived signed HTTPS links.
4. SMTP for verification and password-reset emails.

## Recommended: one free VM (Oracle Cloud Always Free), $0/month

Background, limits and risks: [FREE_ARCHITECTURE.md](FREE_ARCHITECTURE.md). Once set up, everything runs on the VM; your own computer can be switched off.

### 1. Oracle account (no billing)
1. Sign up at https://signup.cloud.oracle.com. Choose a **home region** with Ampere A1 capacity (it can't be changed later).
   Oracle asks for a card to verify identity; it may place a small temporary authorization hold. You are not charged unless you upgrade.
2. **Never click "Upgrade to Pay As You Go".** A Free Tier account cannot run paid resources after the 30-day trial.
   During the trial, only create what this guide lists. Anything else would use the trial credit, not your card.

### 2. The VM
1. Compute → Instances → Create instance:
   - **Image:** Canonical Ubuntu 24.04. **Shape:** `VM.Standard.A1.Flex` (Ampere), with 2 OCPU and 12 GB RAM or whatever your Always Free allowance allows. The shape must show the **"Always Free-eligible"** label.
   - **Networking:** create a new VCN with a **public subnet**, and assign a **public IPv4 address**.
   - **SSH keys:** let Oracle generate a key pair and download the private key, or upload your own public key.
   - **Boot volume:** specify a custom size of **150–200 GB**; 200 GB is the Always Free total.
2. If you see "Out of host capacity", try again later. Don't switch to a paid shape.
3. Networking → your VCN → Security Lists → Default → **Add Ingress Rules**: source `0.0.0.0/0`, TCP, destination port `80`; repeat for `443`.

### 3. A domain name pointing at the VM
- **Free:** create a subdomain at https://www.duckdns.org (sign in, add e.g. `yourname`, set the IP to the VM's public IP). Your domain is `yourname.duckdns.org`.
- **Own domain:** add an `A` record pointing at the VM's IP. On Cloudflare set it to **DNS only** (grey cloud).
- Check it from any computer with `nslookup yourname.duckdns.org`. It must show the VM's IP before step 4, or the HTTPS certificate can't be issued.

### 4. Install (about 15 minutes)
Connect over SSH: `ssh -i <private-key> ubuntu@<vm-ip>`. You can also use **Cloud Shell** in the Oracle console, which works from any browser. Then run:
```bash
sudo git clone https://github.com/<you>/<repo>.git /opt/sociallane && cd /opt/sociallane
sudo bash deploy/setup-vm.sh yourname.duckdns.org you@example.com
```
The script:
- installs Docker from Ubuntu's repositories, adds swap and opens ports 80/443 in the VM firewall;
- enables automatic security updates;
- generates `.env` and `deploy/.env` with random secrets;
- makes sign-up **invite-only** (`REGISTRATION_MODE=allowlist`): only your email can register;
- installs the nightly backup timer, then builds and starts everything.

Caddy then obtains the HTTPS certificate automatically and renews it before it expires.

### 5. Your account
1. Open `https://yourname.duckdns.org` and sign up with the email you gave the script.
2. Until email is configured, the verification link is in the logs:
   `sudo docker compose -f /opt/sociallane/deploy/docker-compose.yml logs app | grep -A3 "Subject: Verify"`
3. **Copy `/opt/sociallane/.env` to a password manager** (`sudo cat /opt/sociallane/.env`). It holds `TOKEN_ENCRYPTION_KEY`, which you need to restore connected accounts from a backup.
4. To invite someone, add their email to `ALLOWED_SIGNUP_EMAILS` in `.env` (comma-separated). Then run `sudo docker compose -f deploy/docker-compose.yml up -d app`.

### 6. Email (optional but recommended)
1. Put a free SMTP URL in `.env`:
   - Brevo free: `smtp://<login>:<smtp-key>@smtp-relay.brevo.com:587`
   - Gmail with an app password: `smtp://you%40gmail.com:<app-password>@smtp.gmail.com:587`
2. Run `sudo docker compose -f deploy/docker-compose.yml up -d app` to apply it.

### 7. Off-site backups (free)
Nightly backups already go to `/var/backups/sociallane` (14 kept). To also keep an encrypted copy in your free Google Drive:
1. `sudo apt-get install -y rclone`, then `sudo rclone config`. Create a remote named `gdrive` of type `drive`, and answer **No** to "Use web browser to automatically authenticate?".
2. rclone then prints a `rclone authorize "drive" "…"` command. Run it on any computer with a browser (rclone must be installed there; this is a one-time step), approve access, and paste the result back.
3. Then:
   ```bash
   sudo install -d -m 700 /etc/sociallane
   sudo sh -c 'openssl rand -base64 32 > /etc/sociallane/backup.pass && chmod 600 /etc/sociallane/backup.pass'
   printf 'BACKUP_PASSPHRASE_FILE=/etc/sociallane/backup.pass\nBACKUP_RCLONE_REMOTE=gdrive:sociallane-backups\n' | sudo tee /etc/sociallane/backup.env
   sudo systemctl start sociallane-backup.service && sudo journalctl -u sociallane-backup -n 5 --no-pager
   ```
4. Save `backup.pass` (`sudo cat /etc/sociallane/backup.pass`) in your password manager next to `.env`.

Video files are not copied off-site: they're too big for free storage. After a total loss, upcoming posts need their videos re-uploaded.

### 8. Monitoring
| What | How |
|---|---|
| Everything at a glance | Admin page in the app: worker heartbeat, failed posts and jobs, disk usage |
| Machine-readable health | `https://<domain>/api/health?strict=1`: `200` when the database and worker are OK, `503` otherwise |
| Alerts by email | GitHub repo → Settings → Secrets and variables → Actions → **Variables** → `HEALTHCHECK_URL` = the URL above. The hourly *Uptime* workflow then emails you when it fails (free for public repos; re-enable it on the Actions tab if GitHub pauses it after 60 days without commits) |
| In-app | Failed posts, expiring platform connections and low disk space create notifications (and emails once SMTP is set) |
| On the VM | `sudo docker compose -f /opt/sociallane/deploy/docker-compose.yml ps` and `... logs --tail 100 app` |

### 9. Recovery runbook
| Symptom | Do this |
|---|---|
| Site down, VM running | `cd /opt/sociallane && sudo docker compose -f deploy/docker-compose.yml ps`, then `... up -d`. Check `... logs --tail 200 app` |
| VM stopped (Oracle reclaimed it or maintenance) | Oracle console → Instances → **Start**. Everything starts by itself. Posts less than 6 h overdue are published; older ones are paused and you're notified |
| Worker "stale" on the Admin page | `sudo docker compose -f deploy/docker-compose.yml restart app` |
| Disk almost full | Delete unused videos; lower `VIDEO_RETENTION_DAYS`; run `sudo docker system prune -f` to remove old images |
| HTTPS certificate error | Check DNS still points at the VM; `... logs caddy`. Ports 80/443 must stay open |
| VM or account lost | New VM (steps 2–4) **with your saved `.env` copied to `/opt/sociallane/.env` before running setup**. Then copy a backup from Google Drive (`sudo rclone copy gdrive:sociallane-backups /var/backups/sociallane`, after setting up rclone again) and restore it with `sudo BACKUP_PASSPHRASE_FILE=/etc/sociallane/backup.pass bash deploy/restore.sh /var/backups/sociallane/<file>.gpg`. Point DNS at the new IP |

### Updating
```bash
cd /opt/sociallane && sudo git pull && sudo docker compose -f deploy/docker-compose.yml up -d --build && sudo docker image prune -f
```
Migrations run automatically. Posts in progress are checkpointed and resume after the restart.

### Optional local AI

See [FREE_ARCHITECTURE.md §8](FREE_ARCHITECTURE.md#8-local-ai).

---

## Other hosts

The same `deploy/docker-compose.yml` runs on any Linux machine with Docker: a computer at home, or a paid VPS if you ever choose one. Nothing is Oracle-specific.

An S3-compatible bucket (`STORAGE_DRIVER=s3`) is still supported, but it isn't part of the $0 setup: R2 and similar services bill automatically beyond their free allowance. If you use one, its CORS policy must allow `PUT` from your origin and expose the `ETag` header.

## Running web and worker separately (scaling)

Use the same image twice:

- Web: command `node server.js` (set `SKIP_MIGRATIONS=1` on all but one service, or run `npx prisma migrate deploy` as a release step).
- Worker: command `node dist/worker.mjs`. Run as many as you like. Workers on `STORAGE_DRIVER=local` must share the storage volume with the web service.

## Environment variables

All variables are documented in [`.env.example`](../.env.example). Required in production: `APP_URL`, `DATABASE_URL`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, storage settings, and `SMTP_URL` (without it, users can't verify their email). The app validates configuration at startup and refuses to start with invalid values.

## Backups and keys

- **Database:** nightly `pg_dump` via `deploy/backup.sh` (see above).
- **`TOKEN_ENCRYPTION_KEY`:** rotating it invalidates stored platform tokens. Users then reconnect accounts; nothing else is affected.
- **`SESSION_SECRET`:** rotating it doesn't log users out (sessions are random tokens stored hashed), but it invalidates outstanding signed local-storage media links.
