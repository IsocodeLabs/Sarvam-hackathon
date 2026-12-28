import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { inWindow } from './planner.js';

// Only real push services: anything else would let a reader make this server call any address.
const HOSTS = /^(fcm\.googleapis\.com|web\.push\.apple\.com|(.+\.)?push\.services\.mozilla\.com|.+\.notify\.windows\.com)$/;
// Push services may use this address to report problems. shortcut: placeholder contact, replace before a public launch.
const CONTACT = 'mailto:hello@example.com';

const b64 = (value) => Buffer.from(value).toString('base64url');

export function isPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2000 || !URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && HOSTS.test(url.hostname);
}

function vapidKey(db) {
  const saved = db.get("SELECT value FROM meta WHERE key = 'vapid'");
  if (saved) return JSON.parse(saved.value);
  const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  db.run("INSERT INTO meta (key, value) VALUES ('vapid', ?)", JSON.stringify(jwk));
  return jwk;
}

export function publicKey(db) {
  const { x, y } = vapidKey(db);
  return b64(Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]));
}

export async function pushRing(db, user, at) {
  if (!inWindow(at, user.tz)) return;
  const key = createPrivateKey({ key: vapidKey(db), format: 'jwk' });
  const k = publicKey(db);
  await Promise.all(db.all('SELECT endpoint FROM pushSubs WHERE userId = ?', user.id).map(async ({ endpoint }) => {
    const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT };
    const unsigned = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify(claims))}`;
    const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { authorization: `vapid t=${unsigned}.${signature}, k=${k}`, ttl: '60', urgency: 'high' },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel();
      if (res.status === 404 || res.status === 410) db.run('DELETE FROM pushSubs WHERE endpoint = ?', endpoint);
      else if (!res.ok) console.error(`push refused with ${res.status} by ${claims.aud}`);
    } catch (err) {
      console.error(`push failed: ${err.name}`);
    }
  }));
}
