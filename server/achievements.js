// Profile achievements and daily cached Riya reading pattern insights.
import { localParts } from './planner.js';
import * as groq from './groq.js';
import { INSIGHT_SYSTEM } from './prompts.js';

export const BADGES = [
  { id: 'first_spark', title: 'First Spark', desc: 'Finish your first reading bit.', icon: 'spark' },
  { id: 'answered_ring', title: 'Answered the Ring', desc: 'Pick up a call with Riya.', icon: 'phone' },
  { id: 'on_a_roll', title: 'On a Roll', desc: 'Finish 3 bits in a row.', icon: 'flame' },
  { id: 'comeback_reader', title: 'Comeback Reader', desc: 'Return after 2+ days away.', icon: 'return' },
  { id: 'deep_thinker', title: 'Deep Thinker', desc: 'Save 3 book journal entries.', icon: 'journal' },
  { id: 'early_bird', title: 'Early Bird', desc: 'Read a bit before 9:00 AM.', icon: 'sun' },
  { id: 'no_longer_adhoori', title: 'No Longer Adhoori', desc: 'Finish an entire book!', icon: 'trophy' },
];

export function evaluateAchievements(db, userId, { tz = 'Asia/Kolkata', now = Date.now } = {}) {
  const bits = db.all('SELECT at FROM bits WHERE userId = ? ORDER BY at ASC', userId);
  const callsAnswered = db.get('SELECT count(answeredAt) AS n FROM calls WHERE userId = ?', userId)?.n ?? 0;
  const maxStreak = db.get('SELECT max(finishedStreak) AS m FROM userBooks WHERE userId = ?', userId)?.m ?? 0;
  const finishedBooks = db.get("SELECT count(*) AS n FROM userBooks WHERE userId = ? AND status = 'finished'", userId)?.n ?? 0;
  const savedJournals = db.get("SELECT count(*) AS n FROM journal WHERE userId = ? AND status = 'saved'", userId)?.n ?? 0;

  let comeback = false;
  let early = false;
  for (let i = 0; i < bits.length; i++) {
    const hour = Number(localParts(bits[i].at, tz).time.slice(0, 2));
    if (hour < 9) early = true;
    if (i > 0 && bits[i].at - bits[i - 1].at >= 2 * 24 * 3600_000) comeback = true;
  }

  const earned = new Set();
  if (bits.length >= 1) earned.add('first_spark');
  if (callsAnswered >= 1) earned.add('answered_ring');
  if (bits.length >= 3 || maxStreak >= 3) earned.add('on_a_roll');
  if (comeback) earned.add('comeback_reader');
  if (savedJournals >= 3) earned.add('deep_thinker');
  if (early) earned.add('early_bird');
  if (finishedBooks >= 1) earned.add('no_longer_adhoori');

  const already = new Set(db.all('SELECT badgeId FROM achievements WHERE userId = ?', userId).map((r) => r.badgeId));
  const newlyUnlocked = [];
  for (const id of earned) {
    if (!already.has(id)) {
      db.run('INSERT OR IGNORE INTO achievements (userId, badgeId, unlockedAt) VALUES (?, ?, ?)', userId, id, now());
      newlyUnlocked.push(BADGES.find((b) => b.id === id));
    }
  }
  const unlockedMap = new Map(db.all('SELECT badgeId, unlockedAt FROM achievements WHERE userId = ?', userId).map((r) => [r.badgeId, r.unlockedAt]));
  return {
    all: BADGES.map((b) => ({ ...b, unlocked: unlockedMap.has(b.id), unlockedAt: unlockedMap.get(b.id) ?? null })),
    unlockedCount: unlockedMap.size,
    totalCount: BADGES.length,
    newlyUnlocked: newlyUnlocked.filter(Boolean),
  };
}

export async function generatePatternInsight({ db, userId, stats, tz = 'Asia/Kolkata', now = Date.now, brain = null }) {
  if ((stats.bitsRead ?? 0) + (stats.callsAnswered ?? 0) < 3) return null;
  const day = localParts(now(), tz).date;
  const key = `insight:${userId}:${day}`;
  const cached = db.get('SELECT value FROM meta WHERE key = ?', key)?.value;
  if (cached) return cached;

  const fallback = stats.usualTime
    ? `You usually read around ${stats.usualTime}. Keeping your daily call right around then will make finishing feel effortless.`
    : `You've finished ${stats.bitsRead} bits so far—keep stacking small 3-minute wins!`;

  const ai = brain ?? (groq.hasKey() ? groq : null);
  let text = fallback;
  if (ai) {
    try {
      text = await ai.chat({
        system: INSIGHT_SYSTEM,
        messages: [{ role: 'user', content: JSON.stringify(stats) }],
        maxTokens: 90,
        timeoutMs: 6000,
        chain: 'heavy',
      });
    } catch { /* fallback kept */ }
  }
  db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, text);
  return text;
}
