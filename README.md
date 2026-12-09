# Tuesday Projects

Lightweight task boards for a team of five. Cloudflare Pages + Pages Functions + D1.

**Status:** Phase 1 (boards), Phase 2 (Kanban, Timeline, My Work), Phase 3 (dashboards) and the user admin page are complete. Not deployed.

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
- `functions/api/[[route]].ts` → `server/api.ts`: JSON API on Pages Functions.
- `migrations/`: D1 schema. `seed/seed.sql`: demo data only.
- `shared/types.ts`: types and text limits shared by client and server.

## Data stored and where
- Users (name, email, role), boards, groups, statuses, tasks (name, owner, status, priority, start and due dates, notes), task updates (comments), task completion dates (for completed-per-week reporting), and an audit log of every change (who, what, when).
- No files, attachments or blobs. Text limits: names 200, notes and updates 1,000 characters.
- Cloudflare D1 database created with location hint `oc` (Oceania). **Actual location to be confirmed and recorded here at deploy time.**

## Access control
- Cloudflare Access (email one-time PIN) must protect the whole app, including the `*.pages.dev` hostname and preview deployments.
- The API reads the `Cf-Access-Authenticated-User-Email` header and rejects any email not in the `users` table (403).
- Admins manage the user list in Admin settings. Removing a user unassigns their tasks; their comments and audit history stay.
- Only admins can delete boards. All changes are written to `audit_log`.
- `DEV_USER_EMAIL` is for local development only. It must never be set in production.
- Recommended before go-live: also verify the Access JWT (`Cf-Access-Jwt-Assertion`) server-side.

## Export or delete all data
```bash
wrangler d1 export tuesday-projects --remote --output=backup.sql   # full export
wrangler d1 delete tuesday-projects                                 # delete database and all data
```

## Dependencies (all permissive)
react, react-dom, chart.js (MIT); vite, @vitejs/plugin-react, vitest (MIT); typescript, @cloudflare/workers-types (Apache-2.0); wrangler (MIT OR Apache-2.0).
