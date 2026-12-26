import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { initDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { closeRound } from '../src/closer.js';

async function freshApp() {
  const db = await initDb(':memory:');
  return createApp(db, { closeTime: { h: 11, m: 30 } });
}

// 라운드는 후보와 함께 생성된다. 기본 후보 = 전체 활성 식당(1..6)이라
// 기존 테스트의 모든 투표 대상이 유효 후보가 된다.
const openRound = (app, ids = [1, 2, 3, 4, 5, 6]) =>
  request(app).post('/api/rounds').send({ restaurant_ids: ids });

test('GET /api/members returns 10', async () => {
  const app = await freshApp();
  const res = await request(app).get('/api/members');
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 10);
});

test('GET /api/restaurants returns active only', async () => {
  const app = await freshApp();
  const res = await request(app).get('/api/restaurants');
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 6);
});

test('create round, vote, current tally', async () => {
  const app = await freshApp();
  const created = await openRound(app);
  assert.equal(created.status, 200);
  const rid = created.body.round.id;

  await request(app).post(`/api/rounds/${rid}/vote`)
    .send({ member_id: 1, restaurant_ids: [1, 2] });
  await request(app).post(`/api/rounds/${rid}/vote`)
    .send({ member_id: 2, restaurant_ids: [1] });
  await request(app).post(`/api/rounds/${rid}/vote`)
    .send({ member_id: 3, attending: false });

  const cur = await request(app).get('/api/rounds/current');
  assert.equal(cur.body.tally['1'], 2);
  assert.equal(cur.body.tally['2'], 1);
  assert.equal(cur.body.winner, 1);
  assert.deepEqual(cur.body.attendance.absent, [3]);
  assert.equal(cur.body.attendance.attendingCount, 2);
  assert.equal(cur.body.attendance.notVotedCount, 7);
  // anonymity: no member-id lists for attendees or non-voters
  assert.equal(cur.body.attendance.attending, undefined);
  assert.equal(cur.body.attendance.notVoted, undefined);
});

test('force-close ends an open round, picks winner, and blocks further votes', async () => {
  const app = await freshApp();
  const rid = (await openRound(app)).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });

  const closed = await request(app).post(`/api/rounds/${rid}/close`);
  assert.equal(closed.status, 200);
  assert.equal(closed.body.round.status, 'closed');
  assert.equal(closed.body.round.winner_restaurant_id, 2);
  assert.ok(closed.body.round.closed_at);

  // voting after close is rejected
  const late = await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 2, restaurant_ids: [2] });
  assert.equal(late.status, 409);

  // closing an already-closed round is a 409
  const again = await request(app).post(`/api/rounds/${rid}/close`);
  assert.equal(again.status, 409);

  // closed round is still surfaced as current (so the winner can be shown)
  const cur = await request(app).get('/api/rounds/current');
  assert.equal(cur.body.round.id, rid);
  assert.equal(cur.body.round.status, 'closed');
});

test('force-close on a missing round returns 404', async () => {
  const app = await freshApp();
  const res = await request(app).post('/api/rounds/999/close');
  assert.equal(res.status, 404);
});

test('re-vote replaces previous selection', async () => {
  const app = await freshApp();
  const rid = (await openRound(app)).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [1, 2] });
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [3] });
  const cur = await request(app).get('/api/rounds/current');
  assert.equal(cur.body.tally['3'], 1);
  assert.equal(cur.body.tally['1'], undefined);
});

test('second POST /api/rounds returns 409 while open', async () => {
  const app = await freshApp();
  await openRound(app);
  const second = await openRound(app);
  assert.equal(second.status, 409);
});

test('POST /api/restaurants adds a restaurant', async () => {
  const app = await freshApp();
  const res = await request(app).post('/api/restaurants')
    .send({ name: '테스트국밥', category: '한식', map_url: 'https://map.naver.com/p/search/테스트국밥' });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, '테스트국밥');
  const list = await request(app).get('/api/restaurants');
  assert.equal(list.body.length, 7);
});

test('POST /api/restaurants requires name', async () => {
  const app = await freshApp();
  const res = await request(app).post('/api/restaurants').send({ category: '한식' });
  assert.equal(res.status, 400);
});

test('PATCH /api/restaurants/:id hides restaurant', async () => {
  const app = await freshApp();
  const patch = await request(app).patch('/api/restaurants/1').send({ active: false });
  assert.equal(patch.status, 200);
  assert.equal(patch.body.active, 0);
  const list = await request(app).get('/api/restaurants');
  assert.equal(list.body.length, 5);
});

test('history + rating flow', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await openRound(app)).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 2, restaurant_ids: [2] });
  // force close → winner = restaurant 2
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));

  const rate1 = await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 4, comment: '굿' });
  assert.equal(rate1.status, 200);
  await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 2, rating: 5, comment: '최고' });

  const hist = await request(app).get('/api/rounds');
  assert.equal(hist.body.length, 1);
  assert.equal(hist.body[0].winner.id, 2);
  assert.equal(hist.body[0].avg_rating, 4.5);

  const rHist = await request(app).get('/api/restaurants/2/history');
  assert.equal(rHist.body.visits.length, 1);
  assert.equal(rHist.body.avg_rating, 4.5);
  assert.equal(rHist.body.comments.length, 2);
});

test('rating out of range rejected', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await openRound(app)).body.round.id;
  const res = await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 9 });
  assert.equal(res.status, 400);
});

test('rating an open round is rejected with 409', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await openRound(app)).body.round.id;
  const res = await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 4 });
  assert.equal(res.status, 409);
});

test('rating a nonexistent round returns 404', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const res = await request(app).post('/api/rounds/9999/ratings').send({ member_id: 1, rating: 4 });
  assert.equal(res.status, 404);
});

test('rating a closed round succeeds (happy path)', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await openRound(app)).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));
  const res = await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 4, comment: 'good' });
  assert.equal(res.status, 200);
});

test('hidden winner still appears in current round payload', async () => {
  const app = await freshApp();
  const rid = (await openRound(app)).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [1] });
  const patch = await request(app).patch('/api/restaurants/1').send({ active: false });
  assert.equal(patch.status, 200);

  const cur = await request(app).get('/api/rounds/current');
  assert.equal(cur.body.winner, 1);
  assert.ok(cur.body.restaurants.some(r => r.id === 1));
});

test('POST /api/rounds requires at least one candidate', async () => {
  const app = await freshApp();
  const res = await request(app).post('/api/rounds').send({ restaurant_ids: [] });
  assert.equal(res.status, 400);
});

test('POST /api/rounds with only invalid ids returns 400', async () => {
  const app = await freshApp();
  const res = await request(app).post('/api/rounds').send({ restaurant_ids: [9999] });
  assert.equal(res.status, 400);
});

test('current payload returns only this round\'s candidates', async () => {
  const app = await freshApp();
  await openRound(app, [1, 2]);
  const cur = await request(app).get('/api/rounds/current');
  assert.equal(cur.body.restaurants.length, 2);
  assert.deepEqual(cur.body.restaurants.map(r => r.id).sort(), [1, 2]);
});

test('voting for a non-candidate restaurant returns 400', async () => {
  const app = await freshApp();
  const rid = (await openRound(app, [1, 2])).body.round.id;
  const res = await request(app).post(`/api/rounds/${rid}/vote`)
    .send({ member_id: 1, restaurant_ids: [3] });
  assert.equal(res.status, 400);
});

test('archive resets current view but keeps the round ratable', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await request(app).post('/api/rounds').send({ restaurant_ids: [1, 2] })).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [1] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));

  const arc = await request(app).post(`/api/rounds/${rid}/archive`);
  assert.equal(arc.status, 200);
  assert.equal(arc.body.ok, true);

  // no longer the current round
  const cur = await request(app).get('/api/rounds/current');
  assert.equal(cur.body.round, null);

  // still ratable (history preserved)
  const rate = await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 5 });
  assert.equal(rate.status, 200);

  // a fresh round can be opened again
  const again = await request(app).post('/api/rounds').send({ restaurant_ids: [1] });
  assert.equal(again.status, 200);
});

test('POST /api/rounds/:id/archive on missing round returns 404', async () => {
  const app = await freshApp();
  const res = await request(app).post('/api/rounds/9999/archive');
  assert.equal(res.status, 404);
});

test('archived rounds still appear in history', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await request(app).post('/api/rounds').send({ restaurant_ids: [2] })).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));
  await request(app).post(`/api/rounds/${rid}/archive`);

  const hist = await request(app).get('/api/rounds');
  assert.equal(hist.body.length, 1);
  assert.equal(hist.body[0].winner.id, 2);

  const rHist = await request(app).get('/api/restaurants/2/history');
  assert.equal(rHist.body.visits.length, 1);
});

// --- restaurant hashtags ---
test('POST /api/restaurants stores normalized tags (strip #, dedupe)', async () => {
  const app = await freshApp();
  const created = await request(app).post('/api/restaurants')
    .send({ name: '테스트국밥', category: '한식', tags: '가성비, #웨이팅 웨이팅' });
  assert.equal(created.status, 200);
  assert.equal(created.body.tags, '가성비 웨이팅');
  const list = await request(app).get('/api/restaurants');
  const row = list.body.find(r => r.name === '테스트국밥');
  assert.equal(row.tags, '가성비 웨이팅');
});

test('PATCH /api/restaurants/:id updates tags without hiding the restaurant', async () => {
  const app = await freshApp();
  const res = await request(app).patch('/api/restaurants/1').send({ tags: '#혼밥 조용함' });
  assert.equal(res.status, 200);
  assert.equal(res.body.tags, '혼밥 조용함');
  assert.equal(res.body.active, 1); // tags-only edit must not hide it
  const list = await request(app).get('/api/restaurants');
  assert.ok(list.body.some(r => r.id === 1)); // still visible
});

test('PATCH /api/restaurants/:id can still hide via active=false', async () => {
  const app = await freshApp();
  const res = await request(app).patch('/api/restaurants/1').send({ active: false });
  assert.equal(res.body.active, 0);
});

// --- history comments (author-attributed one-line reviews) ---
test('GET /api/rounds returns author-attributed comments, excluding empty ones', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await request(app).post('/api/rounds').send({ restaurant_ids: [2] })).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));
  await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 4, comment: '맛있었어요' });
  await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 2, rating: 5, comment: '' }); // empty → excluded

  const hist = await request(app).get('/api/rounds');
  const round = hist.body.find(r => r.id === rid);
  assert.ok(Array.isArray(round.comments));
  assert.equal(round.comments.length, 1);
  assert.equal(round.comments[0].name, '팀원1');
  assert.equal(round.comments[0].rating, 4);
  assert.equal(round.comments[0].comment, '맛있었어요');
});

// --- hide a round from history (soft: data retained) ---
test('POST /api/rounds/:id/hide removes it from history but keeps data', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await request(app).post('/api/rounds').send({ restaurant_ids: [2] })).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));
  await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 4, comment: 'x' });

  const before = await request(app).get('/api/rounds');
  assert.ok(before.body.some(r => r.id === rid));

  const hid = await request(app).post(`/api/rounds/${rid}/hide`);
  assert.equal(hid.status, 200);

  const after = await request(app).get('/api/rounds');
  assert.ok(!after.body.some(r => r.id === rid)); // gone from the history list

  // soft hide: ratings row retained
  const cnt = (await db.execute({ sql: 'SELECT COUNT(*) c FROM ratings WHERE round_id=?', args: [rid] })).rows[0].c;
  assert.equal(Number(cnt), 1);
});

test('hidden round is also excluded from per-restaurant history', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await request(app).post('/api/rounds').send({ restaurant_ids: [2] })).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));
  await request(app).post(`/api/rounds/${rid}/hide`);
  const rHist = await request(app).get('/api/restaurants/2/history');
  assert.equal(rHist.body.visits.length, 0);
});

test('POST /api/rounds/:id/hide 404 for missing round', async () => {
  const app = await freshApp();
  const res = await request(app).post('/api/rounds/99999/hide');
  assert.equal(res.status, 404);
});

// --- restaurants list carries rating summary for the candidate screen ---
async function winAndRate(app, db, restId, ratings) {
  const rid = (await request(app).post('/api/rounds').send({ restaurant_ids: [restId] })).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [restId] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));
  for (const r of ratings) {
    await request(app).post(`/api/rounds/${rid}/ratings`).send(r);
  }
  return rid;
}

test('GET /api/restaurants includes avg_rating, rating_count, comments', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  await winAndRate(app, db, 2, [
    { member_id: 1, rating: 4, comment: '맛있어요' },
    { member_id: 2, rating: 5, comment: '' }, // empty comment excluded from list, counts toward avg
  ]);
  const list = await request(app).get('/api/restaurants');
  const r2 = list.body.find(r => r.id === 2);
  assert.equal(r2.avg_rating, 4.5);
  assert.equal(r2.rating_count, 2);
  assert.equal(r2.comments.length, 1);
  assert.equal(r2.comments[0].name, '팀원1');
  assert.equal(r2.comments[0].comment, '맛있어요');
  const r1 = list.body.find(r => r.id === 1);
  assert.equal(r1.avg_rating, null);
  assert.deepEqual(r1.comments, []);
});

test('GET /api/restaurants excludes hidden rounds from rating summary', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = await winAndRate(app, db, 3, [{ member_id: 1, rating: 5, comment: '굿' }]);
  await request(app).post(`/api/rounds/${rid}/hide`);
  const list = await request(app).get('/api/restaurants');
  const r3 = list.body.find(r => r.id === 3);
  assert.equal(r3.avg_rating, null);
  assert.deepEqual(r3.comments, []);
});

// --- hard delete: permanently remove a round and all its data ---
test('DELETE /api/rounds/:id permanently removes the round and its data', async () => {
  const db = await initDb(':memory:');
  const app = createApp(db, { closeTime: { h: 11, m: 30 } });
  const rid = (await request(app).post('/api/rounds').send({ restaurant_ids: [2] })).body.round.id;
  await request(app).post(`/api/rounds/${rid}/vote`).send({ member_id: 1, restaurant_ids: [2] });
  await closeRound(db, rid, new Date(2026, 6, 3, 11, 30, 0));
  await request(app).post(`/api/rounds/${rid}/ratings`).send({ member_id: 1, rating: 4, comment: 'x' });

  const del = await request(app).delete(`/api/rounds/${rid}`);
  assert.equal(del.status, 200);

  const hist = await request(app).get('/api/rounds');
  assert.ok(!hist.body.some(r => r.id === rid));

  // hard delete: no orphan rows remain in any table
  const count = async (t) => Number((await db.execute({ sql: `SELECT COUNT(*) c FROM ${t} WHERE round_id=?`, args: [rid] })).rows[0].c);
  assert.equal(await count('ratings'), 0);
  assert.equal(await count('votes'), 0);
  assert.equal(await count('round_candidates'), 0);
  const round = (await db.execute({ sql: 'SELECT COUNT(*) c FROM rounds WHERE id=?', args: [rid] })).rows[0].c;
  assert.equal(Number(round), 0);
});

test('DELETE /api/rounds/:id 404 for missing round', async () => {
  const app = await freshApp();
  const res = await request(app).delete('/api/rounds/99999');
  assert.equal(res.status, 404);
});
