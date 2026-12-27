// Verifies the Cloudflare Access JWT (Cf-Access-Jwt-Assertion) so a spoofed email header is never trusted.
export interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
export type KeySource = (teamDomain: string) => Promise<Jwk[]>;

const b64urlToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJson = (s: string) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

let cache: { team: string; keys: Jwk[]; at: number } | null = null;
export const fetchAccessKeys: KeySource = async (team) => {
  if (cache && cache.team === team && Date.now() - cache.at < 3600_000) return cache.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error(`Could not load Access keys (${r.status})`);
  const keys = ((await r.json()) as { keys: Jwk[] }).keys;
  cache = { team, keys, at: Date.now() };
  return keys;
};

/** Returns the verified email, or null if the token is missing or invalid. */
export async function verifyAccessJwt(token: string | null, team: string, aud: string, keys: KeySource = fetchAccessKeys, now = Date.now()): Promise<string | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = b64urlJson(parts[0]); const payload = b64urlJson(parts[1]);
    if (header.alg !== 'RS256') return null;
    let jwk = (await keys(team)).find((k) => k.kid === header.kid);
    if (!jwk && keys === fetchAccessKeys) {
      cache = null;
      jwk = (await keys(team)).find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
    if (!ok) return null;
    const auds: string[] = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 < now) return null;
    if (typeof payload.nbf === 'number' && payload.nbf * 1000 > now + 60_000) return null;
    if (payload.iss !== `https://${team}`) return null;
    return typeof payload.email === 'string' ? payload.email : null;
  } catch { return null; }
}
