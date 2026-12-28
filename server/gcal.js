// Plug-and-play Google Calendar API (OAuth 2.0) integration.
// Works gracefully when GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set yet.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const SCOPE = 'https://www.googleapis.com/auth/calendar.events email';

export function isConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

export function redirectUri(reqOrigin = 'http://localhost:3000') {
  return process.env.GOOGLE_REDIRECT_URI?.trim() || `${reqOrigin}/api/integrations/google/callback`;
}

function cipherKey(db) {
  const raw = process.env.GOOGLE_TOKEN_KEY?.trim();
  if (raw) return createHash('sha256').update(raw).digest();
  // Derive a persistent per-install key from the database's generated VAPID secret so tokens remain encrypted across restarts.
  const vapid = db.get("SELECT value FROM meta WHERE key = 'vapid'")?.value || 'adhoori-fallback-key';
  return createHash('sha256').update(`gcal:${vapid}`).digest();
}

export function encryptToken(db, plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cipherKey(db), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptToken(db, stored) {
  const [ivB, tagB, encB] = String(stored ?? '').split('.');
  if (!ivB || !tagB || !encB) throw new Error('bad encrypted token');
  const decipher = createDecipheriv('aes-256-gcm', cipherKey(db), Buffer.from(ivB, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encB, 'base64url')), decipher.final()]).toString('utf8');
}

export function authUrl({ state, origin }) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID.trim(),
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function exchangeCode({ code, origin }) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID.trim(),
      client_secret: process.env.GOOGLE_CLIENT_SECRET.trim(),
      redirect_uri: redirectUri(origin),
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  return res.json();
}

export async function getAccessToken(db, userId) {
  const row = db.get('SELECT * FROM googleAuth WHERE userId = ?', userId);
  if (!row) return null;
  if (row.accessToken && row.expiresAt > Date.now() + 60_000) return row.accessToken;
  if (!isConfigured() || !row.refreshTokenEnc) return null;
  const refresh = decryptToken(db, row.refreshTokenEnc);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refresh,
      client_id: process.env.GOOGLE_CLIENT_ID.trim(),
      client_secret: process.env.GOOGLE_CLIENT_SECRET.trim(),
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  db.run('UPDATE googleAuth SET accessToken = ?, expiresAt = ? WHERE userId = ?', data.access_token, Date.now() + (data.expires_in ?? 3600) * 1000, userId);
  return data.access_token;
}

export function buildCalendarEvent({ bookTitle, reason, startMs, tz = 'Asia/Kolkata', appUrl = 'http://localhost:3000/#/read' }) {
  const start = new Date(startMs).toISOString();
  const end = new Date(startMs + 10 * 60_000).toISOString();
  return {
    summary: `Reading call with Riya: ${bookTitle}`,
    description: `${reason || 'Your scheduled 3-minute reading session with Riya.'}\n\nOpen Adhoori: ${appUrl}`,
    start: { dateTime: start, timeZone: tz },
    end: { dateTime: end, timeZone: tz },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }, { method: 'popup', minutes: 0 }] },
  };
}

export async function syncCallEvent(db, { userId, callId, bookTitle, reason, startMs, tz, appUrl }) {
  const token = await getAccessToken(db, userId).catch(() => null);
  if (!token) return null;
  const row = db.get('SELECT calendarEventId FROM calls WHERE id = ?', callId);
  const event = buildCalendarEvent({ bookTitle, reason, startMs, tz, appUrl });
  const base = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  const url = row?.calendarEventId ? `${base}/${encodeURIComponent(row.calendarEventId)}` : base;
  const res = await fetch(url, {
    method: row?.calendarEventId ? 'PATCH' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const created = await res.json().catch(() => null);
  if (created?.id) db.run('UPDATE calls SET calendarEventId = ? WHERE id = ?', created.id, callId);
  return created?.id ?? null;
}

export async function deleteCallEvent(db, { userId, eventId }) {
  if (!eventId) return;
  const token = await getAccessToken(db, userId).catch(() => null);
  if (!token) return;
  await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
}
