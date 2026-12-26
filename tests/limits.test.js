import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { initDb } from '../src/db.js';
import { createApp } from '../src/server.js';

test('rejects oversized input and hides internal error messages', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db);
  const long = await request(app).post('/api/restaurants').send({ name: 'a'.repeat(501) });
  assert.equal(long.status, 400);
  const huge = await request(app).post('/api/restaurants').send({ name: 'a'.repeat(20000) });
  assert.equal(huge.status, 413);
  const broken = await request(app).post('/api/restaurants').send({ name: { x: 1 } });
  assert.equal(broken.status, 500);
  assert.equal(broken.body.error, '서버 오류가 발생했어요');
});

test('deployed app limits writes per IP', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { openHours: true, now: () => new Date('2026-12-28T11:00:00+09:00') });
  const write = (ip) => request(app).post('/api/members').set('x-forwarded-for', ip).send({});
  for (let i = 0; i < 100; i++) assert.equal((await write('1.1.1.1')).status, 400);
  assert.equal((await write('1.1.1.1')).status, 429);
  assert.equal((await write('2.2.2.2')).status, 400);
  assert.equal((await request(app).get('/api/members').set('x-forwarded-for', '1.1.1.1')).status, 200);
});
