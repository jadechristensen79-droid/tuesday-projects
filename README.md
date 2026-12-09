# Tuesday Projects

Lightweight task boards for a team of five. Cloudflare Pages + Pages Functions + D1.

**Status:** Phase 1 (boards), Phase 2 (Kanban, Timeline, My Work), Phase 3 (dashboards), Phase 4 (automations and email reminders, in stub mode) and the user admin page are complete. Not deployed.

## Run locally
```bash
npm install
cp .dev.vars.example .dev.vars      # sets DEV_USER_EMAIL (stands in for Cloudflare Access locally)
npm run db:migrate && npm run db:seed
npm run preview                      # build + wrangler pages dev on http://localhost:8788
npm test                             # API tests (in-memory SQLite)
```
For UI hot reload run `npx wrangler pages dev dist --port 8788` in one terminal and `npm run dev` in another.

## Architecture
- `src/`: React single-page app (Vite build to `dist/`).
- `workers/scheduler/`: a separate Worker. Its cron runs the 7:30am weekday job (daily reminders, Monday summary, due-date automations), and it sends all email through Cloudflare's `send_email` binding. It has no public URL; the Pages app reaches it only through the `EMAILER` service binding.
- `server/notify.ts`: email templates, delivery and the notification log. `server/automations.ts`: board rules.
- `functions/api/[[route]].ts` → `server/api.ts`: JSON API on Pages Functions.
- `migrations/`: D1 schema. `seed/seed.sql`: demo data only.
- `shared/types.ts`: types and text limits shared by client and server.

## Data stored and where
- Users (name, email, role), boards, groups, statuses, tasks (name, owner, status, priority, start and due dates, notes), task updates (comments), task completion dates (for completed-per-week reporting), board automation rules, each user's reminder on/off setting, a notification log (recipient, subject, email body, result) of every email sent or stubbed, and an audit log of every change (who, what, when).
- No files, attachments or blobs. Text limits: names 200, notes and updates 1,000 characters.
- Cloudflare D1 database created 09/12/2026 with location hint `oc` (Oceania), id `afe9da44-ed6e-4a45-8d47-39cb2c31c48e`. Hosted on tuesday-projects.pages.dev.

## Access control
- Cloudflare Access (email one-time PIN) protects the whole app, including `*.pages.dev` preview hostnames.
- The API **verifies the Access JWT** (`Cf-Access-Jwt-Assertion` header or `CF_Authorization` cookie). It checks the signature against the team's public keys, plus audience (`ACCESS_AUD`), issuer (`ACCESS_TEAM_DOMAIN`) and expiry. A bare email header is never trusted.
- **Fails closed:** if `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` are not set (and `DEV_USER_EMAIL` isn't either), every API call returns 503.
- Verified emails must also be in the `users` table (otherwise 403). `BOOTSTRAP_ADMIN_EMAIL` creates the first admin, and only while the user list is empty.
- Admins manage the user list in Admin settings. Removing a user unassigns their tasks; their comments and audit history stay.
- Only admins can delete boards. All changes are written to `audit_log`.
- `DEV_USER_EMAIL` is for local development only. It must never be set in production.
- **Claude connector (`/mcp`):** a Model Context Protocol endpoint (`server/mcp.ts`, no extra dependencies). Every tool calls the same `/api` routes in-process with the caller's Access credentials, so JWT checks, the user list, validation, admin-only actions and `audit_log` all apply unchanged. Sign-in for Claude uses Cloudflare Access Managed OAuth (see `deploy/DEPLOY.md` step 8). Delete tools are flagged destructive so Claude asks before using them. No task data is stored by the connector.

## Deploying
- **Dashboard (no CLI):** run `npm run package`, then follow `DEPLOY.md` inside `release/tuesday-projects-deploy.zip` (source: `deploy/DEPLOY.md`). The Pages upload uses `deploy/pages-worker.ts` bundled as `_worker.js`.
- **CLI:** `wrangler pages deploy dist` (uses `functions/`) and `wrangler deploy --config workers/scheduler/wrangler.toml`.

## Email reminders and automations
- **Stub mode is the default** (`EMAIL_MODE = "stub"`): nothing is sent; every email is written to the notification log, viewable with a preview in Admin settings. Switch to `"live"` only after approval.
- Daily, 07:30 Brisbane, Monday to Friday (cron `30 21 * * SUN-THU` UTC): each user with reminders on gets one email listing overdue tasks and tasks due by the next working day. No email if there is nothing to report.
- Mondays: a summary of all open tasks, grouped by owner, to every user with reminders on.
- Automations (per board): *When* status changes to X / a task is assigned / due date is within N days, *then* email the owner / change status / set start or due date to today + N. Rule changes never trigger other rules. People are not emailed about changes they made themselves. A due-date rule fires once per task per due date.
- Admin settings has a "Send test email to me" button and a "Run daily job now" button.
- Teams notifications: not built. A later option is a Teams Workflows (Power Automate) webhook per channel, called from `deliver()`; it needs QRA ICT approval.

### Email setup at deploy time (Cloudflare)
1. Use a domain (or subdomain zone) on Cloudflare dedicated to this app, separate from other sites. Enable **Email Routing** on it.
2. In Email Routing → Destination addresses, add and verify the team's addresses. `send_email` only delivers to verified destinations.
3. Set `EMAIL_FROM` (e.g. `tasks@<that domain>`) and `APP_URL` in both `wrangler.toml` files.
4. Junk-folder protection, in that zone's DNS:
   - **SPF:** Email Routing adds `v=spf1 include:_spf.mx.cloudflare.net ~all`. Keep exactly one SPF record.
   - **DKIM:** Email Routing publishes the DKIM key automatically. Confirm it shows as configured in the Email Routing settings.
   - **DMARC:** add TXT `_dmarc` = `v=DMARC1; p=quarantine; rua=mailto:<a monitored address>` (start with `p=none` for a week if unsure).
5. Ask QRA ICT to allow-list the sending address/domain if mail lands in quarantine.
6. Deploy the scheduler Worker first (`wrangler deploy --config workers/scheduler/wrangler.toml`), then the Pages project. Send a test email, then set `EMAIL_MODE = "live"` in both configs.

## Export or delete all data
```bash
wrangler d1 export tuesday-projects --remote --output=backup.sql   # full export
wrangler d1 delete tuesday-projects                                 # delete database and all data
```

## Dependencies (all permissive)
react, react-dom, chart.js (MIT); no email library (MIME is built in `server/notify.ts`); vite, @vitejs/plugin-react, vitest (MIT); typescript, @cloudflare/workers-types (Apache-2.0); wrangler (MIT OR Apache-2.0).
