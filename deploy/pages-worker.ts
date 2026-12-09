// Pages "advanced mode" entry (_worker.js) for dashboard drag-and-drop deploys.
// Same behaviour as functions/api/[[route]].ts: /api/* goes to the API, everything else is static assets.
import { handleApi, type Env } from '../server/api';

interface PagesEnv extends Omit<Env, 'mailer'> { ASSETS: Fetcher; EMAILER?: Fetcher }

export default {
  async fetch(request: Request, env: PagesEnv): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const mailer: Env['mailer'] = env.EMAILER
      ? async (m) => {
          const r = await env.EMAILER!.fetch('https://scheduler/send', { method: 'POST', body: JSON.stringify(m) });
          if (!r.ok) throw new Error(`Email sender: ${await r.text()}`);
        }
      : undefined;
    return handleApi(request, { ...env, mailer });
  },
};
