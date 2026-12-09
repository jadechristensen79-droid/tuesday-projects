// Scheduler + email sender Worker.
//  - Cron: weekdays 07:30 Brisbane -> daily reminders, Monday summary, due-date automations.
//  - fetch: POST /send, reachable only through the Pages project's service binding (workers_dev = false, no routes).
import { EmailMessage } from 'cloudflare:email';
import type { Env as ApiEnv } from '../../server/api';
import { runDaily, type Mailer } from '../../server/notify';

interface Env extends Omit<ApiEnv, 'mailer'> { SEND_EMAIL: SendEmail }

const mailerFor = (env: Env): Mailer => async (m) => { await env.SEND_EMAIL.send(new EmailMessage(m.from, m.to, m.raw)); };

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runDaily({ ...env, mailer: mailerFor(env) }).then((r) => console.log('daily job', JSON.stringify(r))));
  },
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method !== 'POST' || new URL(req.url).pathname !== '/send') return new Response('Not found', { status: 404 });
    try {
      const m = (await req.json()) as Parameters<Mailer>[0];
      await mailerFor(env)(m);
      return new Response('ok');
    } catch (e) {
      return new Response((e as Error).message, { status: 502 });
    }
  },
} satisfies ExportedHandler<Env>;
