import { computeWinner } from './aggregate.js';

export function parseCloseTime(str) {
  const [h, m] = String(str).split(':').map(Number);
  return { h, m };
}

export function closeThreshold(createdAtISO, closeTime) {
  const created = new Date(createdAtISO);
  const t = new Date(created);
  t.setHours(closeTime.h, closeTime.m, 0, 0);
  if (t < created) t.setDate(t.getDate() + 1);
  return t;
}

export function shouldClose(round, nowDate, closeTime) {
  if (round.status !== 'open') return false;
  return nowDate >= closeThreshold(round.created_at, closeTime);
}

export async function closeRound(db, roundId, nowDate) {
  const { rows: votes } = await db.execute({
    sql: 'SELECT member_id, restaurant_id, attending FROM votes WHERE round_id = ?',
    args: [roundId],
  });
  const winner = computeWinner(votes);
  await db.execute({
    sql: "UPDATE rounds SET status='closed', winner_restaurant_id=?, closed_at=? WHERE id=?",
    args: [winner, nowDate.toISOString(), roundId],
  });
  return (await db.execute({ sql: 'SELECT * FROM rounds WHERE id=?', args: [roundId] })).rows[0];
}

export async function runAutoClose(db, nowDate, closeTime) {
  const { rows: openRounds } = await db.execute("SELECT * FROM rounds WHERE status='open'");
  const closedIds = [];
  for (const round of openRounds) {
    if (shouldClose(round, nowDate, closeTime)) {
      await closeRound(db, round.id, nowDate);
      closedIds.push(round.id);
    }
  }
  return closedIds;
}
