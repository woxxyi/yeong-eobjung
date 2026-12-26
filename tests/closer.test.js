import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initDb } from '../src/db.js';
import { parseCloseTime, closeThreshold, shouldClose, closeRound, runAutoClose } from '../src/closer.js';

test('parseCloseTime parses HH:MM', () => {
  assert.deepEqual(parseCloseTime('11:30'), { h: 11, m: 30 });
});

test('closeThreshold: created before close time → same day', () => {
  const created = new Date(2026, 6, 3, 9, 0, 0).toISOString(); // Jul 3 09:00 local
  const t = closeThreshold(created, { h: 11, m: 30 });
  assert.equal(t.getFullYear(), 2026);
  assert.equal(t.getHours(), 11);
  assert.equal(t.getMinutes(), 30);
  assert.equal(t.getDate(), 3);
});

test('closeThreshold: created after close time → next day', () => {
  const created = new Date(2026, 6, 3, 12, 0, 0).toISOString(); // Jul 3 12:00 local
  const t = closeThreshold(created, { h: 11, m: 30 });
  assert.equal(t.getDate(), 4);
});

test('shouldClose true only when open and past threshold', () => {
  const created = new Date(2026, 6, 3, 9, 0, 0).toISOString();
  const round = { status: 'open', created_at: created };
  assert.equal(shouldClose(round, new Date(2026, 6, 3, 11, 30, 0), { h: 11, m: 30 }), true);
  assert.equal(shouldClose(round, new Date(2026, 6, 3, 11, 0, 0), { h: 11, m: 30 }), false);
  assert.equal(shouldClose({ ...round, status: 'closed' }, new Date(2026, 6, 4), { h: 11, m: 30 }), false);
});

test('closeRound sets winner and status', async () => {
  const db = await initDb(':memory:');
  const now = new Date(2026, 6, 3, 9, 0, 0);
  const r = await db.execute({ sql: "INSERT INTO rounds (created_at, status) VALUES (?, 'open')", args: [now.toISOString()] });
  const rid = Number(r.lastInsertRowid);
  await db.execute({ sql: 'INSERT INTO votes (round_id, member_id, restaurant_id, attending) VALUES (?,?,?,1)', args: [rid, 1, 2] });
  await db.execute({ sql: 'INSERT INTO votes (round_id, member_id, restaurant_id, attending) VALUES (?,?,?,1)', args: [rid, 2, 2] });
  await db.execute({ sql: 'INSERT INTO votes (round_id, member_id, restaurant_id, attending) VALUES (?,?,?,1)', args: [rid, 3, 3] });
  const closeAt = new Date(2026, 6, 3, 11, 30, 0);
  const updated = await closeRound(db, rid, closeAt);
  assert.equal(updated.status, 'closed');
  assert.equal(updated.winner_restaurant_id, 2);
  assert.ok(updated.closed_at);
});

test('runAutoClose closes eligible open rounds', async () => {
  const db = await initDb(':memory:');
  const created = new Date(2026, 6, 3, 9, 0, 0).toISOString();
  const r = await db.execute({ sql: "INSERT INTO rounds (created_at, status) VALUES (?, 'open')", args: [created] });
  const closed = await runAutoClose(db, new Date(2026, 6, 3, 11, 30, 0), { h: 11, m: 30 });
  assert.deepEqual(closed, [Number(r.lastInsertRowid)]);
});
