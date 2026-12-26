import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { initDb } from '../src/db.js';
import { createApp } from '../src/server.js';

test('API opens only on weekdays 10:30-12:30 KST; cron stays reachable', async () => {
  const db = await initDb(':memory:');
  let at;
  const app = createApp(db, { openHours: true, now: () => new Date(at), cronSecret: '' });
  const status = async (iso, path = '/api/members') => {
    at = iso;
    return (await request(app).get(path)).status;
  };
  // 2026-12-28 = 월요일
  assert.equal(await status('2026-12-28T10:29:59+09:00'), 503);
  assert.equal(await status('2026-12-28T10:30:00+09:00'), 200);
  assert.equal(await status('2026-12-28T12:29:59+09:00'), 200);
  assert.equal(await status('2026-12-28T12:30:00+09:00'), 503);
  assert.equal(await status('2027-01-08T11:00:00+09:00'), 200); // 금
  assert.equal(await status('2027-01-02T11:00:00+09:00'), 503); // 토
  assert.equal(await status('2027-01-03T11:00:00+09:00'), 503); // 일
  for (const holiday of ['2027-01-01', '2027-02-09', '2027-05-05', '2027-09-15', '2027-12-27']) {
    assert.equal(await status(`${holiday}T11:00:00+09:00`), 503, holiday);
  }
  assert.equal(await status('2026-12-28T20:00:00+09:00', '/api/cron/close'), 200);
});
