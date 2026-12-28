import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { buildCalendarEvent, decryptToken, encryptToken, isConfigured } from '../server/gcal.js';

test('gcal encrypts and decrypts refresh tokens cleanly', () => {
  const db = openDb(mkdtempSync(join(tmpdir(), 'adhoori-gcal-')));
  db.run("INSERT INTO meta (key, value) VALUES ('vapid', '{\"x\":\"test\"}')");
  const secret = '1//0gFakeRefreshToken_XYZ';
  const enc = encryptToken(db, secret);
  assert.notEqual(enc, secret);
  assert.equal(decryptToken(db, enc), secret);
  db.close();
});

test('buildCalendarEvent builds a valid 10-minute Google Calendar event with reminders', () => {
  const startMs = Date.parse('2026-12-29T15:30:00Z');
  const ev = buildCalendarEvent({ bookTitle: 'How to Live on 24 Hours a Day', reason: 'Daily reading call', startMs, tz: 'Asia/Kolkata' });
  assert.match(ev.summary, /Riya.*How to Live/);
  assert.equal(ev.start.timeZone, 'Asia/Kolkata');
  assert.equal(Date.parse(ev.end.dateTime) - Date.parse(ev.start.dateTime), 10 * 60_000);
  assert.equal(ev.reminders.overrides.length, 2);
});

test('isConfigured reflects GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET presence', () => {
  const oldId = process.env.GOOGLE_CLIENT_ID;
  const oldSecret = process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  assert.equal(isConfigured(), false);
  process.env.GOOGLE_CLIENT_ID = 'cid';
  process.env.GOOGLE_CLIENT_SECRET = 'csec';
  assert.equal(isConfigured(), true);
  if (oldId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = oldId;
  if (oldSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = oldSecret;
});
