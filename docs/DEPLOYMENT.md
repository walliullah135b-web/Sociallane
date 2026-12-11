# Deployment

SocialLane runs as **one Docker image** that contains the web app, the worker and ffmpeg. It needs:

1. A host that keeps a container running 24/7. **The worker must not sleep**, so free plans that spin down when idle aren't suitable for the worker.
2. PostgreSQL.
3. Storage for videos: the server's own disk (default), served to Instagram/Facebook through short-lived signed HTTPS links.
4. SMTP for verification and password-reset emails.

## Recommended: one free VM (Oracle Cloud Always Free), $0/month

Background, limits and risks: [FREE_ARCHITECTURE.md](FREE_ARCHITECTURE.md).

1. **Create the Oracle account** (cloud.oracle.com/free). Pick your home region carefully, because it can't be changed; for Pakistan, a nearby region with A1 capacity. Don't upgrade to Pay As You Go.
2. **Create one VM:** shape `VM.Standard.A1.Flex` with 2 OCPU / 12 GB (or whatever your Always Free allowance shows), image Ubuntu 24.04, boot volume about 150–200 GB, and your SSH key. If you see "Out of host capacity", retry later.
3. **Networking:** in the VCN's security list add Ingress rules for TCP 80 and TCP 443 from `0.0.0.0/0`. Note the VM's public IP. If you ever terminate and recreate the VM, the IP changes and the DNS record must be updated.
4. **DNS:** add an `A` record for your domain pointing at the VM's IP. On Cloudflare set it to **DNS only** (grey cloud). Or create a free `yourname.duckdns.org` subdomain.
5. **Install** (via SSH):
   ```bash
   sudo git clone <your-repo-url> /opt/sociallane && cd /opt/sociallane
   sudo bash deploy/setup-vm.sh your.domain.example you@example.com
   ```
   The script installs Docker, adds swap, opens the VM firewall, enables automatic security updates, generates `.env` and `deploy/.env` with random secrets, installs the nightly backup timer and starts the stack.
6. **Copy `.env` somewhere safe and offline** (password manager). It holds `TOKEN_ENCRYPTION_KEY`, which a backup needs to restore connected accounts.
7. **Email:** put a free SMTP URL in `.env`, then `docker compose -f deploy/docker-compose.yml up -d app`. Examples:
   - Brevo free: `smtp://<login>:<smtp-key>@smtp-relay.brevo.com:587`
   - Gmail with an app password: `smtp://you%40gmail.com:<app-password>@smtp.gmail.com:587`
8. Open `https://your.domain.example`, register with the email you passed as admin, then add platform credentials ([OAUTH_SETUP.md](OAUTH_SETUP.md)).

### Backups

- **Nightly:** `deploy/backup.sh` runs `pg_dump` into `/var/backups/sociallane` and keeps 14 copies.
- **Off the server (strongly recommended):**
  ```bash
  sudo apt-get install -y rclone && sudo rclone config        # e.g. a Google Drive remote (free 15 GB)
  sudo install -d -m 700 /etc/sociallane
  sudo sh -c 'openssl rand -base64 32 > /etc/sociallane/backup.pass && chmod 600 /etc/sociallane/backup.pass'
  sudo tee /etc/sociallane/backup.env >/dev/null <<ENV
  BACKUP_PASSPHRASE_FILE=/etc/sociallane/backup.pass
  BACKUP_RCLONE_REMOTE=gdrive:sociallane-backups
  ENV
  sudo systemctl start sociallane-backup.service && sudo journalctl -u sociallane-backup -n 5
  ```
  Keep a copy of `backup.pass` with your `.env`.
- **Restore:** `sudo bash deploy/restore.sh /path/to/sociallane-db-<time>.dump[.gpg]`.
- **Videos are not backed up off-site.** Posts not yet published would need their videos uploaded again after a total loss.

### Monitoring

- **Admin page:** worker heartbeat, failures and disk usage.
- **Health endpoint:** `https://your.domain/api/health?strict=1` returns 503 when the database or the worker is down.
- **External check:** add the repository variable `HEALTHCHECK_URL` on GitHub to enable the hourly check in `.github/workflows/uptime.yml`. GitHub emails you on failure.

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

## Updating

On the VM: `cd /opt/sociallane && sudo git pull && sudo docker compose -f deploy/docker-compose.yml up -d --build`. Migrations run automatically on start. A deploy stops the old container gracefully. In-flight posts are checkpointed and resumed by the new one.

## Backups and keys

- **Database:** nightly `pg_dump` via `deploy/backup.sh` (see above).
- **`TOKEN_ENCRYPTION_KEY`:** rotating it invalidates stored platform tokens. Users then reconnect accounts; nothing else is affected.
- **`SESSION_SECRET`:** rotating it doesn't log users out (sessions are random tokens stored hashed), but it invalidates outstanding signed local-storage media links.
