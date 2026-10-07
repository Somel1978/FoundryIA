# Modules for Virtual Tabletops

The self-hosted home for code projects building modules for virtual tabletops.

**Public site** — visitors can browse your public projects, read the code with syntax highlighting,
download the source, suggest issues, propose fixes by editing a file in the browser, and download
the releases you've published.

Each project page has a cover thumbnail and a gallery of images and videos (uploads or
YouTube/Vimeo links) right below the description.

**Admin area** (`/admin`) — create projects, switch them between public and private, manage the
image/video gallery and thumbnail, upload code
(a `.zip` or a local folder), manage releases and their downloadable files, moderate issues, and
review suggested fixes as diffs and apply them with one click.

## Stack

| Path               | What                                                                 |
| ------------------ | -------------------------------------------------------------------- |
| `apps/web`         | Next.js 16 (App Router, Server Actions) + Tailwind CSS v4 + Shiki + Lucide |
| `packages/db`      | Drizzle ORM schema, migrations and client (SQLite via better-sqlite3) |
| `packages/storage` | On-disk storage for code snapshots and release files (zip-safe)      |
| `packages/env`     | Shared path resolution (monorepo root, data directory)              |
| `packages/tsconfig`| Shared TypeScript configs                                            |

Managed with **pnpm workspaces** and **Turborepo**.

## Getting started

Requires Node.js 22+ and pnpm 10.

```bash
pnpm install
pnpm setup-env                        # asks for an admin password, creates .env
pnpm db:seed                          # optional: adds a sample public project
pnpm dev                              # http://localhost:3000
```

Sign in at <http://localhost:3000/admin>.

`.env` holds secrets, so it's git-ignored and never in the repository. Each machine needs its own:
run `pnpm setup-env` there. It writes a hashed admin password and a random `SESSION_SECRET`. Run it
again any time to change the password. (Files starting with a dot are hidden; use `ls -a` to see it.)

### Can't sign in?

The login page and the server log (`[config] …` at startup) say exactly what's wrong. Common causes:

- **No `.env` yet / env file in the wrong place.** Run `pnpm setup-env` in the project folder, then **restart**.
- **`$` in the password inside `apps/web/.env*`.** Next.js expands `$VAR` there (even in quotes),
  silently changing the password. Use `pnpm hash-password` → `ADMIN_PASSWORD_HASH`, put it in the
  repo-root `.env` (read literally), or escape it as `\$`.
- **Too many attempts.** After 10 failures in 15 minutes that IP is locked out; wait or restart.

The database is migrated automatically on first use. All runtime data (SQLite DB, code snapshots,
release files) lives in `./data` by default — set `DATA_DIR` to move it. Back that folder up.

## Scripts

| Command            | Description                                     |
| ------------------ | ----------------------------------------------- |
| `pnpm dev`         | Run the web app in development mode             |
| `pnpm build`       | Production build of all apps                    |
| `pnpm start`       | Start the production build                      |
| `pnpm typecheck`   | Type-check every workspace                      |
| `pnpm test`        | Run unit tests                                  |
| `pnpm db:generate` | Generate a SQL migration after editing `packages/db/src/schema.ts` |
| `pnpm db:migrate`  | Apply migrations explicitly                     |
| `pnpm db:seed`     | Insert a sample project                         |
| `pnpm setup-env`   | Create/update `.env` (admin password + session secret) |
| `pnpm hash-password` | Print an `ADMIN_PASSWORD_HASH` for your password |
| `pnpm pm2:start` … | Run under PM2. See [Keeping it running with PM2](#keeping-it-running-with-pm2-recommended) |

## How it works

- **Code snapshots.** Each upload becomes an immutable snapshot on disk; one of them is *live* per
  project. You can roll back by making an older snapshot live. Archives with a single top-level
  folder (like GitHub's "Download ZIP") are unwrapped; `.git`, `node_modules` and build folders are
  skipped. Paths are validated to prevent zip-slip / path traversal.
- **Suggested fixes.** A visitor edits one file in the browser; the server stores a unified diff
  against the snapshot they saw. Applying it creates a new live snapshot. If the code moved on in
  the meantime, the diff is re-applied as a patch and conflicts are reported instead of overwriting.
- **Issues** are hidden until you choose to list them publicly, and you can attach a public response.
- **Media.** Images (JPG/PNG/GIF/WebP/AVIF) and videos (MP4/WebM/MOV) are verified by their file
  signature, not their name; SVG and HTML are rejected. Videos stream with seeking (HTTP Range).
  The first uploaded image becomes the thumbnail; star another to change it.
- **Foundry VTT modules** get a permanent manifest link for manual install and updates (see below).
- **Releases** start as drafts; attach files, then publish. Download counts are tracked.
- **Visibility.** Private projects (and their files, releases and downloads) return 404 to visitors;
  while signed in as admin you can preview them on the public pages.
- **Auth.** Single admin password; sessions are signed JWT cookies (`SESSION_SECRET`). Admin pages,
  server actions and upload endpoints each verify the session. Public forms include a honeypot field.

## Foundry VTT modules (manual install link)

Projects that ship a Foundry VTT module get an **Install in Foundry VTT** button with a permanent
manifest link:

```
https://<PUBLIC_URL>/p/<project>/module.json
```

Users paste it into Foundry → **Add-on Modules → Install Module → Manifest URL**. Foundry's
**Check for Updates** re-reads the same link, so publishing a release with a higher `version` *is*
the update. No Foundry marketplace listing is needed.

**Publishing a module version**

1. Create a release and upload the module zip. A zip containing a `module.json` is detected
   automatically. Or click **Use as Foundry module** next to an uploaded zip.
2. `module.json` can sit at the zip root, or in a folder next to other things (e.g. `module/` +
   `plugin/`). In the folder case Foundry is served a zip of just that folder, and the full upload
   stays downloadable as-is.
3. Publish. The install link serves the published release with the **highest module version**.
   Publishing an older hotfix never downgrades new installs.

When served, `module.json` is the file from the zip with `manifest` set to the permanent link and
`download` set to `/p/<project>/releases/<tag>/module.zip`. `url`, `bugs` and `changelog` are filled
in if empty. Foundry installs and updates count as release downloads.

Checks on upload: a missing or invalid `module.json`, a bad or changed module `id` (Foundry matches
updates by id), and a missing `version` are rejected. The admin page warns about a missing
`compatibility`, a version that doesn't match the tag, and a version that isn't newer than an
already published one. A pinned per-version link is also available on the Releases page.

**Set `PUBLIC_URL`** (e.g. `https://code.example.com`, asked by `pnpm setup-env`). Installed modules
keep the manifest link forever, so it must not depend on how someone reached the site. Make sure
Cloudflare doesn't challenge `/p/*/module.json` or `/p/*/releases/*/module.zip` (Bot Fight Mode /
Under Attack): Foundry fetches them from its server, not from a browser.

## Deploying (behind a Cloudflare Tunnel)

`pnpm start` listens on **all interfaces (`0.0.0.0`)**, port `PORT` (default 3000). Any Node 22 host
with a persistent disk works. TLS is terminated by Cloudflare; the tunnel talks plain HTTP to the app.

```bash
pnpm install --frozen-lockfile
pnpm build
PORT=3000 DATA_DIR=/var/lib/foundry \
ADMIN_PASSWORD_HASH='scrypt:…' SESSION_SECRET="$(openssl rand -base64 48)" \
pnpm start
```

> `PORT` must be a real environment variable. Next.js binds the port before reading `.env` files.
> The other settings can also go in the repo-root `.env` or `apps/web/.env.local`.

Point the tunnel's ingress at the app, e.g. in your cloudflared config:

```yaml
ingress:
  - hostname: code.example.com
    service: http://<app-host>:3000
  - service: http_status:404
```

What the app does to work well behind the tunnel:

- **Admin login stays disabled** until the password is ≥ 12 chars and `SESSION_SECRET` is ≥ 32 chars.
  The login page and startup log list what's missing; the public site keeps working.
- **Real client IPs** come from `CF-Connecting-IP`. They're used for rate limits: 10 failed admin
  logins per 15 min, and 10 issues / 10 fixes per hour for each visitor IP.
- **Redirects** use the public hostname that cloudflared forwards (`Host` + `X-Forwarded-Proto`),
  not the internal `localhost:PORT`.
- **Uploads** are capped at `MAX_UPLOAD_MB` (default 100) to match Cloudflare's request-body limit
  (100 MB Free/Pro, 200 MB Business, 500 MB Enterprise). For bigger release files, raise it only if
  your plan allows.
- **Security headers** (HSTS, `X-Frame-Options: DENY`, `nosniff`, referrer policy) on every
  response. Admin pages are sent `Cache-Control: private, no-store` so Cloudflare never caches them.
- **Admin cookie** is marked `Secure` whenever the browser is on HTTPS (through Cloudflare), and
  not on plain `http://<lan-ip>:3000`, so signing in works both ways. Override with `COOKIE_SECURE`.
- **Server Actions** accept the public hostname automatically, because cloudflared forwards the
  original `Host`. If your tunnel overrides it (`httpHostHeader`), list the public hostname in
  `ALLOWED_ORIGINS`.

Recommendations:
- If the tunnel runs on the same machine, you can firewall port 3000 so only cloudflared reaches it.
  The app listens on all interfaces, but the tunnel is the only thing that needs it.
- Consider putting `/admin*` behind a Cloudflare Access policy as a second lock.
- Back up `DATA_DIR`: it holds the database, code snapshots and release files.

### Keeping it running with PM2 (recommended)

PM2 is included as a dev dependency, so no global install is needed. It runs `next start` directly
(single instance: SQLite and the login rate limiter live in one process), restarts it on crashes
with exponential back-off, restarts it if memory passes 1 GB, and writes timestamped logs to `logs/`.

```bash
pnpm install && pnpm build
pnpm setup-env                 # once: admin password + session secret
PORT=3000 pnpm pm2:start       # start in the background and remember it
pnpm exec pm2 startup          # once: prints a sudo command, run it to start PM2 on boot
pnpm exec pm2 save             # after startup: remember the process list
```

| Command               | What it does                                                     |
| --------------------- | ---------------------------------------------------------------- |
| `pnpm pm2:status`     | Is it running? Uptime, restarts, memory                          |
| `pnpm pm2:logs`       | Follow the logs (also in `logs/out.log`, `logs/error.log`)       |
| `pnpm pm2:restart`    | Restart (picks up `.env` changes)                                |
| `pnpm pm2:stop`       | Stop the server                                                  |
| `pnpm update-server`  | Back up `data/`, `git pull`, install, build, restart, health-check |

`GET /api/health` returns `{"status":"ok"}` when the server and database are up. Use it for an
uptime monitor. `pnpm update-server` keeps the last 10 data backups in `data-backups/`. Expect a
few seconds of downtime while it restarts.

Settings live in `ecosystem.config.cjs`. `PORT` is read when you run `pm2:start`, and
`pm2 save`/`resurrect` remember it.

### Alternative: systemd

Example systemd unit (`/etc/systemd/system/vtt-modules.service`):

```ini
[Unit]
Description=Modules for Virtual Tabletops
After=network.target

[Service]
WorkingDirectory=/opt/foundry
Environment=NODE_ENV=production PORT=3000 DATA_DIR=/var/lib/foundry
EnvironmentFile=/etc/foundry.env   # ADMIN_PASSWORD_HASH=… and SESSION_SECRET=…
ExecStart=/usr/bin/env pnpm start
Restart=on-failure
User=foundry

[Install]
WantedBy=multi-user.target
```

Serverless platforms without a persistent filesystem are not supported as-is, because the database
and uploads are stored on local disk.
