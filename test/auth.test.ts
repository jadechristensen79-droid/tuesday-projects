import { describe, it, expect, beforeAll } from 'vitest';
import { handleApi, type Env } from '../server/api';
import type { Jwk } from '../server/auth';
import { makeDb } from './d1';

const TEAM = 'demo.cloudflareaccess.com'; const AUD = 'aud123';
let priv: CryptoKey; let jwk: Jwk;
const b64url = (b: Uint8Array | string) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function sign(payload: Record<string, unknown>, kid = 'k1') {
  const h = b64url(JSON.stringify({ alg: 'RS256', kid })); const p = b64url(JSON.stringify(payload));
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', priv, new TextEncoder().encode(`${h}.${p}`)));
  return `${h}.${p}.${b64url(sig)}`;
}
const good = (email: string, extra = {}) => ({ email, aud: [AUD], iss: `https://${TEAM}`, exp: Math.floor(Date.now() / 1000) + 600, ...extra });

beforeAll(async () => {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  priv = kp.privateKey;
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey) as JsonWebKey;
  jwk = { kid: 'k1', kty: 'RSA', n: pub.n!, e: pub.e! };
});

function env(seed = true): Env {
  return { DB: makeDb(seed), ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, accessKeys: async () => [jwk], BOOTSTRAP_ADMIN_EMAIL: 'boss@example.com' };
}
async function me(e: Env, headers: Record<string, string>) {
  const r = await handleApi(new Request('http://x/api/me', { headers }), e); return { status: r.status, data: await r.json() as any };
}

describe('Cloudflare Access JWT', () => {
  it('accepts a valid token', async () => {
    const r = await me(env(), { 'cf-access-jwt-assertion': await sign(good('alex.manager@example.com')) });
    expect(r.status).toBe(200); expect(r.data.email).toBe('alex.manager@example.com');
  });
  it('accepts the CF_Authorization cookie', async () => {
    expect((await me(env(), { cookie: `a=b; CF_Authorization=${await sign(good('alex.manager@example.com'))}` })).status).toBe(200);
  });
  it('ignores a spoofed email header', async () => {
    expect((await me(env(), { 'cf-access-authenticated-user-email': 'demo.admin@example.com' })).status).toBe(401);
  });
  it('rejects wrong audience, issuer, expiry, key and tampering', async () => {
    const e = env();
    for (const t of [
      await sign(good('alex.manager@example.com', { aud: ['other'] })),
      await sign(good('alex.manager@example.com', { iss: 'https://evil.cloudflareaccess.com' })),
      await sign(good('alex.manager@example.com', { exp: 1 })),
      await sign(good('alex.manager@example.com'), 'unknown-kid'),
    ]) expect((await me(e, { 'cf-access-jwt-assertion': t })).status).toBe(401);
    const t = await sign(good('alex.manager@example.com')); const [h, , sg] = t.split('.');
    const forged = `${h}.${b64url(JSON.stringify(good('demo.admin@example.com')))}.${sg}`;
    expect((await me(e, { 'cf-access-jwt-assertion': forged })).status).toBe(401);
  });
  it('bootstraps the first admin only while the user list is empty', async () => {
    const e = env(false);
    expect((await me(e, { 'cf-access-jwt-assertion': await sign(good('someone@example.com')) })).status).toBe(403);
    const r = await me(e, { 'cf-access-jwt-assertion': await sign(good('Boss@Example.com')) });
    expect(r.status).toBe(200); expect(r.data.role).toBe('admin');
    const seeded = env(true); // users exist: bootstrap must not fire
    expect((await me(seeded, { 'cf-access-jwt-assertion': await sign(good('boss@example.com')) })).status).toBe(403);
  });
});
