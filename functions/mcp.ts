import type { Env } from '../server/api';
import { handleMcp } from '../server/mcp';

interface PagesEnv extends Omit<Env, 'mailer'> { EMAILER?: Fetcher }

// /mcp: Claude connector endpoint (Model Context Protocol). Same sign-in as the app.
export const onRequest: PagesFunction<PagesEnv> = ({ request, env }) => {
  const mailer: Env['mailer'] = env.EMAILER
    ? async (m) => {
        const r = await env.EMAILER!.fetch('https://scheduler/send', { method: 'POST', body: JSON.stringify(m) });
        if (!r.ok) throw new Error(`Email sender: ${await r.text()}`);
      }
    : undefined;
  return handleMcp(request, { ...env, mailer });
};
