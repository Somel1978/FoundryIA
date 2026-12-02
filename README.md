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
| `packages/mcp`     | Read-only MCP server (tools, access tokens) mounted at `/api/mcp`    |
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
- **AI agents** can read code and uploaded files through a token-protected MCP endpoint (see below).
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

## AI agents (MCP)

Claude Code and other AI agents can read your projects through the
[Model Context Protocol](https://modelcontextprotocol.io). The endpoint is read-only:

```
https://<PUBLIC_URL>/api/mcp        (Streamable HTTP, Authorization: Bearer <token>)
```

Three ways to sign in, all managed in **Admin → AI agents (MCP)**:

| Method | For | Notes |
| --- | --- | --- |
| **Access token** (`Authorization: Bearer fvtt_…`) | Claude Code, scripts, Claude connectors' "Request headers" | Created in the admin, shown once |
| **OAuth sign-in** | Claude connectors' "Sign in" (published identity or automatic registration), Claude Code `/mcp` | You sign in on this site and approve; listed under *Connected apps* |
| **No sign-in** | Fallback, off by default | Public projects only; switch on in the admin |

OAuth details: authorization code with PKCE (S256), Dynamic Client Registration and Client ID
Metadata Documents, 1-hour access tokens and rotating 30-day refresh tokens. Discovery is at
`/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, with endpoints
under `/oauth/`. Disconnecting an app in the admin ends its access immediately. Set `PUBLIC_URL`:
Claude requires the advertised resource to equal the URL you enter exactly.

**Adding it to Claude:** Settings → Connectors → Add custom connector, with URL
`https://<PUBLIC_URL>/api/mcp`. Either choose a sign-in option and approve on this site, or choose
"No sign-in" and add the request header `authorization: Bearer fvtt_…`.

Tokens are created in **Admin → AI agents (MCP)**. A token is shown once, and only its hash is stored.
The page gives ready-to-paste setup for the new token. Each token has a scope:

| Access level | Can read |
| --- | --- |
| Public projects only | What any visitor sees: public projects, their live code, published releases |
| All projects | Also private projects, older public code uploads and draft releases |
| All projects + dev code | Also each project's **private dev code** |

**Private dev code.** Each project's Code tab has a second area, *Private dev code*, for
development packages, test harnesses and tooling. It has its own uploads and "current" version, and
it is never shown on the site, in the source download or to visitors. Agents read it with
`code: "dev"` on `list_files`, `read_file` and `search_code`, and only with the access level above.
"All projects" tokens and approvals don't include it. The admin can download any upload as a .zip
from the Code tab.

**Shared dev packages.** Code used by several projects' dev setups (a common test harness, helper
libraries) goes in **Admin → Shared packages**, once, instead of being copied into every project.
Each package records its *original location*, the absolute path it lives at on the development
machine (e.g. `/home/claude/shared/harness-core`). Shared packages are always private: no public
page, not in project lists, visible to agents only with the dev access level.

**Symbolic links.** Upload dev code zipped with `zip -ry` so links stay links (plain `zip -r` copies
the files they point to). Links are recorded, never created on the server, and shown as
`name → target`. Agents see where each one leads:

| Link points to | What agents get |
| --- | --- |
| Somewhere in the same upload | Followed by `read_file` / `list_files` |
| Inside a shared package's original location | Followed into that package |
| Anything else (e.g. a local Foundry VTT install) | Marked "external, not stored here" |

Links to folders work too: `…/core/lib.mjs` resolves through a `core` link. Downloaded .zip files
from the admin recreate the links. **Licensed files such as the Foundry VTT client are never
uploaded**: dev code links to them and setups point those links at the local install.

**Packaging conventions for agents.** The `dev_guide` tool tells agents how to package dev code so
it works on any machine: no hard-coded home paths (resolve from the script's own location, read
`FOUNDRY_ROOT` and similar from the environment), and a `dev.json` at the root:

```json
{
  "requires": ["node >= 20", "python3"],
  "external": { "FOUNDRY_ROOT": { "default": "/home/claude/fvtt", "description": "Foundry VTT install (not stored)" } },
  "shared": ["harness-core"],
  "setup": "npm ci --prefix harness",
  "test": "python3 harness/run.py"
}
```

`get_dev_download` (dev access only) returns a bash script that downloads a project's dev code and
the shared packages it uses through signed links valid for 30 minutes, then re-points every link:
shared ones to the downloaded packages, external ones under `$FOUNDRY_ROOT` (or whichever variables
`dev.json` declares). `.zip` files inside the code can be read in place with `list_zip_contents` /
`read_release_file` and `zip_path`.

Revoking a token cuts access immediately. The admin list shows when each token was last used.
Each token is limited to 300 requests per minute.

**Tools**

| Tool | What it does |
| --- | --- |
| `list_projects`, `get_project` | Projects, code snapshots, releases (notes and files), Foundry module, media |
| `list_files` | Files of the live code (or private dev code, or an older snapshot), with sizes |
| `read_file` | A source file with line numbers, in pages of 2,000 lines (`start_line` / `end_line`) |
| `search_code` | Text or regex search across one or all projects, with path and glob filters |
| `list_zip_contents`, `read_release_file` | Release files or `.zip` files in the code (`zip_path`), including files inside them |
| `view_image` | Gallery images, returned as images the agent can see |
| `list_shared_packages` | Shared dev packages and their original locations (dev access) |
| `dev_guide` | How to package dev code: layout, `dev.json`, links, what to leave out |
| `get_dev_download` | A setup script that rebuilds a project's dev tree on another machine (dev access) |

**Claude Code**

```bash
claude mcp add --transport http vtt-modules https://<PUBLIC_URL>/api/mcp \
  --header "Authorization: Bearer <token>"
```

Other agents that support remote MCP servers use the same URL and header, e.g. in `.mcp.json`:
`{"mcpServers":{"vtt-modules":{"type":"http","url":"…/api/mcp","headers":{"Authorization":"Bearer <token>"}}}}`.
Clients that only run local servers can connect through a bridge such as `mcp-remote`.

The endpoint is served by the same server as the site, which listens on all interfaces (`0.0.0.0`),
so it's reachable wherever the site is: through your Cloudflare Tunnel for internet agents. Set
`PUBLIC_URL` so the admin page and tool results always show the public address.

With Cloudflare Bot Fight Mode or "Under Attack" on, exempt `/api/mcp`, `/oauth/token`,
`/oauth/register` and `/.well-known/oauth-*` as well. Claude calls them from Anthropic's servers
(`160.79.104.0/21`). Agents are not
browsers and can't pass challenges.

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

**"In-memory PM2 is out-of-date".** PM2's background daemon keeps the version of whichever `pm2`
started it. With an older global `pm2` also installed, plain `pm2 update` restarts the daemon *as that
older version*, so the project's `pnpm exec pm2` keeps warning. `pnpm update-server` now moves the
daemon to the project's version by itself (apps are restored). To stop it coming back:

```bash
npm install -g pm2@7.0.4       # make the global pm2 the same version (or: npm rm -g pm2)
pnpm exec pm2 update           # once, if the warning is showing now
pnpm exec pm2 unstartup        # boot script still points at the old pm2: remove it…
pnpm exec pm2 startup          # …and recreate it (run the sudo command it prints)
pnpm exec pm2 save
```

### Backups

**Admin → Backups** packs the whole site into one `.tar.gz`. That covers every project and shared
package, all code uploads (public and dev), releases and their files, media, issues, fix suggestions,
AI agent tokens and settings. Click **Create backup**: it's built in the background (the page
updates by itself) and then listed with a **Download** button. The database is copied in a
consistent state, so you can back up while the site is in use.

Inside each file: `data/` (the database plus `snapshots/`, `releases/` and `media/`), `backup.json`
(counts and the list of projects) and `RESTORE.txt`. `.env` is not included, so keep your own copy.

Backups are written to `data-backups/` (set `BACKUP_DIR` to change it) and kept until you delete
them. The page also lists the automatic backups `pnpm update-server` makes before each update (it
keeps the last 10). Both kinds restore the same way:

```bash
pnpm pm2:stop
mv data data-before-restore-$(date +%Y%m%d-%H%M%S)
tar -xzf site-YYYYMMDD-HHMMSS.tar.gz data
pnpm exec pm2 start vtt-modules
```

A backup from an older version is upgraded automatically when the site starts.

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
