import { handleApi, type Env } from '../../server/api';

interface PagesEnv extends Omit<Env, 'mailer'> { EMAILER?: Fetcher }

export const onRequest: PagesFunction<PagesEnv> = ({ request, env }) => {
  const mailer: Env['mailer'] = env.EMAILER
    ? async (m) => {
        const r = await env.EMAILER!.fetch('https://scheduler/send', { method: 'POST', body: JSON.stringify(m) });
        if (!r.ok) throw new Error(`Email sender: ${await r.text()}`);
      }
    : undefined;
  return handleApi(request, { ...env, mailer });
};
