import { randomUUID } from 'node:crypto';
import { adaptBitWords } from './books.js';
import { userBookOut, userOut } from './db.js';
import { PLANS, afterIgnored, clampToWindow, inWindow, localParts, nextCall, toUtc } from './planner.js';

const RING_MS = 45_000;
const IDLE_MS = 10 * 60_000;
const DAY_MS = 24 * 3600_000;
// "You asked me to call at this time" is only true for so long, for example after the server was down.
const LATE_OK_MS = 15 * 60_000;
const JUST_CALLED_MS = 30 * 60_000;

const dayStart = (at, tz) => toUtc(localParts(at, tz).date, '00:00', tz);
const tomorrow = (at, tz, time = '00:00') => toUtc(new Date(Date.parse(localParts(at, tz).date) + DAY_MS).toISOString().slice(0, 10), time, tz);

const callsToday = (db, user, at) =>
  db.all("SELECT kind, status, dueAt, endedAt FROM calls WHERE userId = ? AND kind != 'now' AND rungAt >= ? ORDER BY rungAt", user.id, dayStart(at, user.tz));

// The first moment a new promise can be kept, 0 for any time: once today's calls are used up, that is tomorrow.
export const callsFrom = (db, user, at) => (callsToday(db, user, at).length >= PLANS[user.plan].callsPerDay ? tomorrow(at, user.tz) : 0);

function pendingPromise(db, user, at, usedToday) {
  const promise = db.get("SELECT id, userBookId, kind, status, dueAt FROM calls WHERE userId = ? AND status = 'scheduled'", user.id);
  if (!promise) return null;
  // The reader's time zone may have changed since the promise was made.
  promise.dueAt = clampToWindow(promise.dueAt, user.tz);
  // The caller already keeps to callsFrom. This is for "Call me in 30 minutes" on the ring, and for a plan lowered since then:
  // the plan's daily limit wins over a promise, so a promise over the limit moves to the same time tomorrow.
  if (usedToday >= PLANS[user.plan].callsPerDay && promise.dueAt < tomorrow(at, user.tz)) {
    promise.dueAt = tomorrow(at, user.tz, localParts(promise.dueAt, user.tz).time);
    db.run('UPDATE calls SET dueAt = ? WHERE id = ?', promise.dueAt, promise.id);
  }
  if (at - promise.dueAt <= LATE_OK_MS) return promise;
  cancelPromises(db, user.id);
  return null;
}

function nextDue(db, user, at) {
  if (!PLANS[user.plan].callsPerDay) return null;
  const today = callsToday(db, user, at);
  const promise = pendingPromise(db, user, at, today.length);
  if (promise) return promise;
  const active = db.get("SELECT id FROM userBooks WHERE id = ? AND status = 'reading'", user.activeUserBookId);
  if (!active) return null;
  // Someone who just hung up, said stop or tapped "Not now" is not rung again minutes later because it is their usual time.
  const session = toUtc(localParts(at, user.tz).date, user.sessionTime, user.tz);
  const doneToday = db.get('SELECT 1 FROM bits WHERE userId = ? AND at >= ?', user.id, dayStart(at, user.tz))
    ?? db.get("SELECT 1 FROM calls WHERE userId = ? AND status IN ('ended', 'declined') AND endedAt >= ?", user.id, session - JUST_CALLED_MS);
  const ask = { user: userOut(user), pending: [] };
  const planned = nextCall({ ...ask, readToday: Boolean(doneToday), callsToday: today, now: at })
    ?? nextCall({ ...ask, readToday: false, callsToday: [], now: tomorrow(at, user.tz) });
  return planned && { ...planned, userBookId: active.id };
}

export const nextCallAt = (db, userId, at) => nextDue(db, db.get('SELECT * FROM users WHERE id = ?', userId), at)?.dueAt ?? null;

export function promiseCall(db, userId, userBookId, when, at) {
  const user = db.get('SELECT * FROM users WHERE id = ?', userId);
  if (!PLANS[user.plan].callsPerDay || !Number.isFinite(when)) return;
  cancelPromises(db, userId);
  // This book may just have been finished on the call. Then the next call is about one that is still open, if there is any.
  const open = db.get("SELECT id FROM userBooks WHERE userId = ? AND status = 'reading' ORDER BY id = ? DESC, id = ? DESC LIMIT 1", userId, userBookId, user.activeUserBookId);
  db.run("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt, reason) VALUES (?, ?, ?, 'promise', 'scheduled', ?, ?)",
    randomUUID(), userId, open?.id ?? userBookId, clampToWindow(Math.max(when, at), user.tz), 'Callback you asked Riya for');
}

export const cancelPromises = (db, userId) => db.run("DELETE FROM calls WHERE userId = ? AND status = 'scheduled'", userId);

export function stopCalling(db, userId) {
  db.run("UPDATE users SET plan = 'read', ignoredStreak = 0 WHERE id = ?", userId);
  cancelPromises(db, userId);
  db.run("UPDATE calls SET status = 'cancelled', endedAt = rungAt WHERE userId = ? AND status = 'ringing' AND kind != 'now'", userId);
}

// `says` survives a natural goodbye for a while, because its audio is fetched after the call has ended.
export function endCall(db, callId, at, { status = 'ended', says = null } = {}) {
  db.run('UPDATE calls SET status = ?, endedAt = ?, state = NULL, turn = NULL, says = ? WHERE id = ?', status, at, says, callId);
}

function missed(db, call, at) {
  endCall(db, call.id, at, { status: 'missed' });
  const user = db.get('SELECT * FROM users WHERE id = ?', call.userId);
  // With the app closed and no notifications allowed, nothing rang on their side. Nobody ignored that call.
  if (!call.shown && !db.get('SELECT 1 FROM pushSubs WHERE userId = ?', user.id)) return user;
  const { plan, ignoredStreak, dropped } = afterIgnored(userOut(user));
  db.run('UPDATE users SET plan = ?, ignoredStreak = ? WHERE id = ?', plan, ignoredStreak, user.id);
  if (dropped) {
    db.run('UPDATE users SET dropNotice = ? WHERE id = ?',
      `You did not pick up 3 calls in a row, so we moved you from ${PLANS[user.plan].label} to ${PLANS[plan].label}. You can change this in Calls.`, user.id);
    if (!PLANS[plan].callsPerDay) cancelPromises(db, user.id);
  }
  const userBook = db.get('SELECT * FROM userBooks WHERE id = ?', call.userBookId);
  const today = localParts(at, user.tz).date;
  if (userBook.missedOn === today) return user;
  const { bitWords, finishedStreak } = adaptBitWords(userBookOut(userBook), 'missed');
  db.run('UPDATE userBooks SET bitWords = ?, finishedStreak = ?, missedOn = ? WHERE id = ?', bitWords, finishedStreak, today, userBook.id);
  return user;
}

// Returns the readers to push to: those whose phone should ring now, and those who just missed a ring, so that their notification
// stops saying "is calling". No ring starts while hasVoice(reader) is false. One reader's bad data must not stop everyone else's calls.
export function tick(db, at, hasVoice) {
  const push = new Map();
  const safely = (work) => {
    try {
      return db.tx(work);
    } catch (err) {
      console.error(`scheduler: ${err.name} ${err.code ?? ''}`);
    }
  };
  for (const call of db.all("SELECT * FROM calls WHERE status = 'ringing' AND rungAt <= ?", at - RING_MS)) {
    // lastAt on a call that only rang: they did pick up, but voice was busy.
    const user = safely(() => (call.kind === 'now' || call.lastAt ? endCall(db, call.id, at, { status: 'cancelled' }) : missed(db, call, at)));
    // After hours of sleep the server would wake people at night with this.
    if (user && at - call.rungAt <= LATE_OK_MS) push.set(user.id, user);
  }
  for (const { id } of db.all("SELECT id FROM calls WHERE status = 'active' AND lastAt <= ?", at - IDLE_MS)) safely(() => endCall(db, id, at));
  db.run("UPDATE calls SET says = NULL, turn = NULL WHERE status = 'ended' AND says IS NOT NULL AND endedAt <= ?", at - IDLE_MS);

  // Most who open the page never start a book, and they must cost nothing here.
  // shortcut: looks at everyone who can be called on each tick, store the next due time once there are thousands.
  const users = db.all(`SELECT * FROM users WHERE plan != 'read'
    AND (EXISTS (SELECT 1 FROM userBooks WHERE id = activeUserBookId AND status = 'reading') OR id IN (SELECT userId FROM calls WHERE status = 'scheduled'))
    AND NOT EXISTS (SELECT 1 FROM calls WHERE userId = users.id AND status IN ('ringing', 'active'))`);
  for (const user of users) {
    safely(() => {
      if (!inWindow(at, user.tz)) return;
      const due = nextDue(db, user, at);
      if (!due || due.dueAt > at || !hasVoice(user)) return;
      if (due.id) db.run("UPDATE calls SET status = 'ringing', rungAt = ? WHERE id = ?", at, due.id);
      else {
        const reason = due.kind === 'reminder' ? 'Missed-call reminder from Riya' : 'Scheduled daily reading call';
        db.run("INSERT INTO calls (id, userId, userBookId, kind, status, dueAt, rungAt, reason) VALUES (?, ?, ?, ?, 'ringing', ?, ?, ?)",
          randomUUID(), user.id, due.userBookId, due.kind, due.dueAt, at, reason);
      }
      push.set(user.id, user);
    });
  }
  return [...push.values()];
}

// A ring cut off by a restart was not ignored by the reader: ring again if it is still a fair time, else let it go.
export function resumeRings(db, at, hasVoice) {
  for (const call of db.all("SELECT c.id, c.userId, c.rungAt, u.tz FROM calls c JOIN users u ON u.id = c.userId WHERE c.status = 'ringing' AND c.kind != 'now'")) {
    if (inWindow(at, call.tz) && call.rungAt >= dayStart(at, call.tz) && hasVoice({ id: call.userId })) db.run('UPDATE calls SET rungAt = ? WHERE id = ?', at, call.id);
    else endCall(db, call.id, at, { status: 'cancelled' });
  }
}
