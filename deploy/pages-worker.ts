// Pages "advanced mode" entry (_worker.js) for dashboard drag-and-drop deploys.
// Same behaviour as functions/: /api/* goes to the API, /mcp to the Claude connector, everything else is static assets.
import { handleApi, type Env } from '../server/api';
import { handleMcp } from '../server/mcp';

interface PagesEnv extends Omit<Env, 'mailer'> { ASSETS: Fetcher; EMAILER?: Fetcher }

export default {
  async fetch(request: Request, env: PagesEnv): Promise<Response> {
    const path = new URL(request.url).pathname;
    const isMcp = path === '/mcp' || path === '/mcp/';
    if (!isMcp && !path.startsWith('/api/')) return env.ASSETS.fetch(request);
    const mailer: Env['mailer'] = env.EMAILER
      ? async (m) => {
          const r = await env.EMAILER!.fetch('https://scheduler/send', { method: 'POST', body: JSON.stringify(m) });
          if (!r.ok) throw new Error(`Email sender: ${await r.text()}`);
        }
      : undefined;
    return isMcp ? handleMcp(request, { ...env, mailer }) : handleApi(request, { ...env, mailer });
  },
};
