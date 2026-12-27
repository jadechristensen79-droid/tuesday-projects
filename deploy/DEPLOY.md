# Deploying Tuesday Projects from the Cloudflare dashboard

No command line is needed. The zip contains:

| File | Used in |
|---|---|
| `tuesday-projects-pages.zip` | Step 2: the app (web pages plus API in `_worker.js`) |
| `database-setup.sql` | Step 1: creates the tables |
| `scheduler-worker.js` | Step 7: 7:30am reminders and email sending (can wait until the email domain is ready) |

The app **refuses all sign-ins until Cloudflare Access is set up (Step 4)**. Deploying first and configuring Access second is safe.

---

## 1. Create the database
1. Go to **Storage & Databases → D1 SQL Database → Create**.
2. Name: `tuesday-projects`. Location: **Oceania (OC)**. Create it.
3. Open the database, then the **Console** tab. Paste all of `database-setup.sql` and run it.
   - If the console only accepts one statement at a time, run each `-- migrations/…` section in order.
4. Check: the **Tables** list shows `users`, `boards`, `groups`, `statuses`, `tasks`, `updates`, `audit_log`, `automations`, `automation_runs` and `notification_log`.

## 2. Upload the app
1. Go to **Workers & Pages → Create → Pages → Use direct upload** (sometimes labelled "Upload assets").
2. Project name: `tuesday-projects`. This gives the address `https://tuesday-projects.pages.dev`.
3. Upload **`tuesday-projects-pages.zip`** (the inner zip), then click **Deploy site**.

## 3. Connect the database and settings
In the Pages project, go to **Settings**:
1. **Bindings → Add → D1 database**: variable name `DB`, database `tuesday-projects`.
2. **Runtime → Compatibility date**: set it to `2026-11-01` or later.
3. **Variables and secrets** (Production), all as plain text:

| Name | Value |
|---|---|
| `EMAIL_MODE` | `stub` |
| `BOOTSTRAP_ADMIN_EMAIL` | your own email address (makes you the first admin) |
| `APP_URL` | `https://tuesday-projects.pages.dev` |
| `ACCESS_TEAM_DOMAIN` | from Step 4, e.g. `yourteam.cloudflareaccess.com` |
| `ACCESS_AUD` | from Step 4, the Application Audience (AUD) tag |

## 4. Put Cloudflare Access in front (sign-in)
1. Go to **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Name: `Tuesday Projects`. Add two public hostnames:
   - `tuesday-projects.pages.dev`
   - `*.tuesday-projects.pages.dev` (covers preview deployments)
3. Policy: **Allow**, Include **Emails**: you and the 4 managers.
4. Login methods: **One-time PIN**.
5. Save. Then:
   - Open the application's settings and copy the **Application Audience (AUD) Tag**. That is `ACCESS_AUD`.
   - Your team domain is under **Zero Trust → Settings → Custom pages** (or Team name). It's `<team>.cloudflareaccess.com`, and that is `ACCESS_TEAM_DOMAIN`.
6. Enter both values in Step 3's variables.

## 5. Redeploy so the settings take effect
Settings only apply to new deployments. Go to Pages project → **Deployments → Create deployment**, and upload `tuesday-projects-pages.zip` again.

## 6. First sign-in
1. Open `https://tuesday-projects.pages.dev`, enter your email and then the PIN.
2. You are created as the first admin. In **Admin settings**, rename yourself and add the 4 managers. Their emails must match the Access policy.
3. Optionally delete the `BOOTSTRAP_ADMIN_EMAIL` variable. It only works while the user list is empty.

The app is now running. Email stays in stub mode: messages are logged in Admin settings, not sent.

---

## 7. Reminders and email (once the new domain is on Cloudflare)
1. **New domain:** go to the domain → **Email → Email Routing → Enable**.
   - Under **Destination addresses**, add and verify all 5 users' addresses. Cloudflare only delivers to verified addresses.
2. **DNS:** keep the SPF record Email Routing adds. Confirm DKIM shows as configured. Add a TXT record:
   - Name: `_dmarc`
   - Value: `v=DMARC1; p=none; rua=mailto:<a monitored address>`
   - After a week with no problems, change `p=none` to `p=quarantine`.
3. **Scheduler Worker:** go to **Workers & Pages → Create → Worker**.
   - Name: `tuesday-projects-scheduler`. Click **Deploy**.
   - Then **Edit code**: replace everything with `scheduler-worker.js` and **Deploy**.
4. In that Worker's **Settings**:
   - **Bindings:**
     - D1 database: `DB` → `tuesday-projects`
     - Send Email: `SEND_EMAIL` (no destination restriction needed; only verified addresses work)
   - **Variables:**
     - `EMAIL_MODE` = `stub`
     - `EMAIL_FROM` = `tasks@<new domain>`
     - `APP_URL` = `https://tuesday-projects.pages.dev`
   - **Triggers → Cron:** `30 21 * * SUN-THU` (07:30 Brisbane, Monday to Friday)
   - **Domains & Routes:** turn off the `workers.dev` route, so the Worker has no public address.
5. In the Pages project: **Settings → Bindings → Add → Service binding**: `EMAILER` → `tuesday-projects-scheduler`.
   - Add `EMAIL_FROM` = `tasks@<new domain>` to the Pages variables too, then redeploy (Step 5).
6. **Test:** in Admin settings click **Send test email to me**. In stub mode it is logged as "stubbed".
7. **Go live, only after Jade approves:**
   - Set `EMAIL_MODE` = `live` on both the Worker and the Pages project, and redeploy Pages.
   - Send a test email again. It should show as "sent" and arrive.
   - If the recipients are QRA addresses, ask ICT to allow-list the domain if it lands in quarantine.

## 8. Connect Claude (optional)
The app has a Claude connector endpoint at `/mcp`. It uses the same sign-in and user list as the app, so Claude can only do what you can do.

1. **Turn on Managed OAuth** (Beta) in Zero Trust > Access controls > Applications > the Tuesday Projects app > Edit > **Advanced settings**:
   - Managed OAuth: **On**. Dynamic client registration: **On**.
   - Allowed redirect URIs: `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`.
   - Leave localhost/loopback clients off. Save.
2. In Claude: Settings > Connectors > **Add custom connector**. Name: `Tuesday Projects`. URL: `https://tuesday-projects.pages.dev/mcp`. Leave the OAuth client ID/secret blank.
3. Select **Connect**, sign in with your listed email and the one-time PIN.
4. Check it works: ask Claude "list my Tuesday boards".

To disconnect: remove the connector in Claude, and/or turn Managed OAuth off (existing tokens stop working once they expire; shorten the access token lifetime in the same screen if needed).

## Updating later
Run `npm run package` in the repo and upload the new `tuesday-projects-pages.zip` as a new deployment. If the release notes mention a new `migrations/*.sql` file, run just that file in the D1 console first.

## Export or delete all data
- **Export:** D1 database → **Backups**, or run `wrangler d1 export tuesday-projects --remote --output=backup.sql`.
- **Delete:** delete the D1 database, the Pages project, the scheduler Worker and the Access application.
