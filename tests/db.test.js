import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initDb } from '../src/db.js';

test('initDb seeds 10 members and 6 restaurants', async () => {
  const db = await initDb(':memory:');
  const members = (await db.execute('SELECT name FROM members ORDER BY id')).rows;
  assert.equal(members.length, 10);
  assert.deepEqual(members.map(m => m.name).slice(0, 3), ['팀원1', '팀원2', '팀원3']);
  const rests = (await db.execute('SELECT name, active FROM restaurants')).rows;
  assert.equal(rests.length, 6);
  assert.ok(rests.every(r => r.active === 1));
});

test('initDb is idempotent (no duplicate seed)', async () => {
  // shared-cache in-memory DB so both initDb passes hit the SAME database,
  // which is what makes this a real idempotency check.
  const url = 'file::memory:?cache=shared';
  await initDb(url);            // first pass seeds
  const db = await initDb(url); // second pass on the same DB must not double rows
  const c = (await db.execute('SELECT COUNT(*) AS c FROM members')).rows[0].c;
  assert.equal(Number(c), 10);
});
