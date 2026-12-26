import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { tally, computeWinner, attendance } from './aggregate.js';
import { runAutoClose, closeRound, parseCloseTime } from './closer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 평일에 걸리는 공휴일만 (출처: 2027년 월력요항).
// ponytail: 2027년까지만 유효. 다음 해 날짜와 임시공휴일은 여기에 직접 추가.
const HOLIDAYS = new Set([
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-03', '2027-05-05',
  '2027-05-13', '2027-07-19', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16',
  '2027-10-04', '2027-10-11', '2027-12-27',
]);

export function createApp(db, opts = {}) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  // 모든 문자열 입력 길이를 한 곳에서 제한
  app.use((req, res, next) => {
    const tooLong = Object.values(req.body || {}).some((v) => typeof v === 'string' && v.length > 500);
    if (tooLong) return res.status(400).json({ error: '입력이 너무 길어요 (500자 이하)' });
    next();
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // 배포에서는 공휴일이 아닌 평일 10:30~12:30(KST)에만 API를 연다. cron 자동 마감은 시간과 무관.
  if (opts.openHours) {
    const now = opts.now || (() => new Date());
    app.use('/api', (req, res, next) => {
      const kst = new Date(now().getTime() + 9 * 3600e3); // 한국은 서머타임 없음
      const day = kst.getUTCDay();
      const min = kst.getUTCHours() * 60 + kst.getUTCMinutes();
      const open = day >= 1 && day <= 5 && !HOLIDAYS.has(kst.toISOString().slice(0, 10))
        && min >= 10 * 60 + 30 && min < 12 * 60 + 30;
      if (open || req.path === '/cron/close') return next();
      res.status(503).json({ error: '평일 오전 10:30 ~ 오후 12:30에만 열려요 🍚' });
    });
  }

  // 배포에서는 IP당 쓰기 요청을 분당 100회로 제한 (사무실은 IP를 공유하므로 넉넉하게)
  // ponytail: 서버리스 인스턴스별 메모리 카운터. 확실한 제한이 필요하면 Vercel Firewall 사용.
  if (opts.openHours) {
    const hits = new Map();
    let minute = 0;
    app.use('/api', (req, res, next) => {
      if (req.method === 'GET') return next();
      const m = Math.floor(Date.now() / 60000);
      if (m !== minute) { minute = m; hits.clear(); }
      const ip = req.get('x-forwarded-for') || req.ip; // Vercel이 덮어써서 위조 불가
      hits.set(ip, (hits.get(ip) || 0) + 1);
      if (hits.get(ip) > 100) return res.status(429).json({ error: '요청이 너무 많아요. 잠시 후 다시 시도하세요' });
      next();
    });
  }

  // thin async query helpers over the libSQL client
  const all = async (sql, args = []) => (await db.execute({ sql, args })).rows;
  const get = async (sql, args = []) => (await db.execute({ sql, args })).rows[0];
  const run = (sql, args = []) => db.execute({ sql, args });
  // wrap async handlers so rejections reach the error middleware instead of hanging
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  const nowISO = () => new Date().toISOString();
  // Normalize a free-form tag input ("가성비, #웨이팅 혼밥") to a canonical
  // space-separated string ("가성비 웨이팅 혼밥"): strip leading '#', split on
  // commas/whitespace, drop blanks, dedupe. Returns null when empty.
  const normalizeTags = (input) => {
    if (input == null) return null;
    const tokens = [...new Set(
      String(input).split(/[,\s]+/).map((t) => t.replace(/^#+/, '').trim()).filter(Boolean),
    )];
    return tokens.length ? tokens.join(' ') : null;
  };
  const closeTime = opts.closeTime || parseCloseTime(process.env.CLOSE_TIME || '11:30');
  const cronSecret = opts.cronSecret ?? process.env.CRON_SECRET;

  app.get('/api/members', wrap(async (req, res) => {
    res.json(await all('SELECT id, name, emoji FROM members ORDER BY id'));
  }));

  // Add a new member to the roster.
  app.post('/api/members', wrap(async (req, res) => {
    const name = String(req.body.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'name required' });
    let emoji = req.body.emoji != null ? String(req.body.emoji).trim() : '';
    if (emoji && [...emoji].length > 4) return res.status(400).json({ error: 'emoji must be 1-4 characters' });
    if (!emoji) {
      const pool = ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐨', '🐯', '🦁', '🐮', '🐷', '🐔', '🐧', '🦆', '🦉', '🐺', '🦄', '🐢', '🐬', '🦓', '🦒', '🦔', '🦝'];
      emoji = pool[Math.floor(Math.random() * pool.length)];
    }
    const r = await run('INSERT INTO members (name, emoji) VALUES (?, ?)', [name, emoji]);
    res.json(await get('SELECT id, name, emoji FROM members WHERE id=?', [Number(r.lastInsertRowid)]));
  }));

  // Update a member's profile emoji and/or name (shared identity).
  app.patch('/api/members/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const existing = await get('SELECT id FROM members WHERE id=?', [id]);
    if (!existing) return res.status(404).json({ error: 'not found' });
    if ('emoji' in req.body) {
      const emoji = String(req.body.emoji ?? '').trim();
      if (!emoji || [...emoji].length > 4) {
        return res.status(400).json({ error: 'emoji must be 1-4 characters' });
      }
      await run('UPDATE members SET emoji=? WHERE id=?', [emoji, id]);
    }
    if ('name' in req.body) {
      const name = String(req.body.name ?? '').trim();
      if (!name) return res.status(400).json({ error: 'name required' });
      await run('UPDATE members SET name=? WHERE id=?', [name, id]);
    }
    res.json(await get('SELECT id, name, emoji FROM members WHERE id=?', [id]));
  }));

  // Delete a member. Also removes their votes/ratings (would otherwise dangle).
  app.delete('/api/members/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const existing = await get('SELECT id FROM members WHERE id=?', [id]);
    if (!existing) return res.status(404).json({ error: 'not found' });
    await db.batch([
      { sql: 'DELETE FROM votes WHERE member_id=?', args: [id] },
      { sql: 'DELETE FROM ratings WHERE member_id=?', args: [id] },
      { sql: 'DELETE FROM members WHERE id=?', args: [id] },
    ], 'write');
    res.json({ ok: true });
  }));

  app.get('/api/restaurants', wrap(async (req, res) => {
    const [restaurants, aggRows, commentRows] = await Promise.all([
      all('SELECT id, name, category, map_url, tags FROM restaurants WHERE active=1 ORDER BY id'),
      // avg/count of ratings from non-hidden rounds each restaurant won
      all(`SELECT ro.winner_restaurant_id AS rid, AVG(ra.rating) AS avg, COUNT(*) AS c
           FROM ratings ra JOIN rounds ro ON ro.id = ra.round_id
           WHERE ro.winner_restaurant_id IS NOT NULL AND COALESCE(ro.hidden,0)=0
           GROUP BY ro.winner_restaurant_id`),
      // one-line reviews (newest first), blank comments excluded
      all(`SELECT ro.winner_restaurant_id AS rid, m.name, m.emoji, ra.rating, ra.comment, ra.created_at
           FROM ratings ra
           JOIN rounds ro ON ro.id = ra.round_id
           JOIN members m ON m.id = ra.member_id
           WHERE ro.winner_restaurant_id IS NOT NULL AND COALESCE(ro.hidden,0)=0
             AND ra.comment IS NOT NULL AND TRIM(ra.comment) <> ''
           ORDER BY ra.created_at DESC`),
    ]);
    const aggById = Object.fromEntries(aggRows.map((a) => [a.rid, a]));
    const commentsById = {};
    for (const c of commentRows) {
      (commentsById[c.rid] ||= []).push({ name: c.name, emoji: c.emoji, rating: c.rating, comment: c.comment });
    }
    res.json(restaurants.map((r) => {
      const agg = aggById[r.id];
      return {
        ...r,
        avg_rating: agg && agg.c ? Math.round(agg.avg * 10) / 10 : null,
        rating_count: agg ? Number(agg.c) : 0,
        comments: (commentsById[r.id] || []).slice(0, 3), // latest 3
      };
    }));
  }));

  async function currentPayload(memberId) {
    const round = await get(
      "SELECT * FROM rounds WHERE status IN ('open','closed') ORDER BY id DESC LIMIT 1",
    );
    if (!round) return { round: null };
    const [votes, members, restaurants, aggRows, commentRows] = await Promise.all([
      all('SELECT member_id, restaurant_id, attending FROM votes WHERE round_id=?', [round.id]),
      all('SELECT id FROM members'),
      all(
        `SELECT r.id, r.name, r.category, r.map_url, r.tags
         FROM round_candidates c JOIN restaurants r ON r.id = c.restaurant_id
         WHERE c.round_id=? ORDER BY r.id`,
        [round.id],
      ),
      // rating avg/count from past (non-hidden) rounds each candidate won
      all(`SELECT ro.winner_restaurant_id AS rid, AVG(ra.rating) AS avg, COUNT(*) AS c
           FROM ratings ra JOIN rounds ro ON ro.id = ra.round_id
           WHERE ro.winner_restaurant_id IS NOT NULL AND COALESCE(ro.hidden,0)=0
           GROUP BY ro.winner_restaurant_id`),
      all(`SELECT ro.winner_restaurant_id AS rid, m.name, m.emoji, ra.rating, ra.comment
           FROM ratings ra
           JOIN rounds ro ON ro.id = ra.round_id
           JOIN members m ON m.id = ra.member_id
           WHERE ro.winner_restaurant_id IS NOT NULL AND COALESCE(ro.hidden,0)=0
             AND ra.comment IS NOT NULL AND TRIM(ra.comment) <> ''
           ORDER BY ra.created_at DESC`),
    ]);
    const aggById = Object.fromEntries(aggRows.map((a) => [a.rid, a]));
    const commentsById = {};
    for (const c of commentRows) {
      (commentsById[c.rid] ||= []).push({ name: c.name, emoji: c.emoji, rating: c.rating, comment: c.comment });
    }
    const enriched = restaurants.map((r) => {
      const agg = aggById[r.id];
      return {
        ...r,
        avg_rating: agg && agg.c ? Math.round(agg.avg * 10) / 10 : null,
        rating_count: agg ? Number(agg.c) : 0,
        comments: (commentsById[r.id] || []).slice(0, 3),
      };
    });
    // Anonymous in display: counts for attending / not-yet-voted; absent shown by name.
    const att = attendance(members, votes);
    const anonAttendance = {
      attendingCount: att.attending.length,
      notVotedCount: att.notVoted.length,
      absent: att.absent,
    };
    // Current member's own vote (so the UI can show "you picked this")
    let myVotes = [];
    let myVoted = false;
    let myAbsent = false;
    if (memberId != null && memberId !== '') {
      const mine = votes.filter((v) => String(v.member_id) === String(memberId));
      myVoted = mine.length > 0;
      myVotes = mine.filter((v) => v.attending && v.restaurant_id != null).map((v) => v.restaurant_id);
      myAbsent = myVoted && myVotes.length === 0;
    }
    return {
      round, tally: tally(votes), winner: computeWinner(votes), attendance: anonAttendance,
      restaurants: enriched, myVotes, myVoted, myAbsent,
    };
  }

  app.get('/api/rounds/current', wrap(async (req, res) => res.json(await currentPayload(req.query.member_id))));

  app.post('/api/rounds', wrap(async (req, res) => {
    const open = await get("SELECT id FROM rounds WHERE status='open'");
    if (open) return res.status(409).json({ error: 'a round is already open' });
    const ids = [...new Set((req.body.restaurant_ids || []).map(Number).filter(Number.isInteger))];
    if (ids.length === 0) return res.status(400).json({ error: 'at least one candidate required' });
    const placeholders = ids.map(() => '?').join(',');
    const valid = (await all(`SELECT id FROM restaurants WHERE id IN (${placeholders})`, ids)).map(r => r.id);
    if (valid.length === 0) return res.status(400).json({ error: 'no valid candidate restaurants' });
    const r = await run("INSERT INTO rounds (created_at, status) VALUES (?, 'open')", [nowISO()]);
    const roundId = Number(r.lastInsertRowid);
    await db.batch(
      valid.map((rid) => ({
        sql: 'INSERT INTO round_candidates (round_id, restaurant_id, created_at) VALUES (?,?,?)',
        args: [roundId, rid, nowISO()],
      })),
      'write',
    );
    res.json({ round: await get('SELECT * FROM rounds WHERE id=?', [roundId]) });
  }));

  // Add candidate restaurant(s) to an already-open round (mid-vote).
  app.post('/api/rounds/:id/candidates', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const round = await get('SELECT * FROM rounds WHERE id=?', [roundId]);
    if (!round) return res.status(404).json({ error: 'round not found' });
    if (round.status !== 'open') return res.status(409).json({ error: 'round not open' });
    const raw = req.body.restaurant_ids || (req.body.restaurant_id != null ? [req.body.restaurant_id] : []);
    const ids = [...new Set(raw.map(Number).filter(Number.isInteger))];
    if (!ids.length) return res.status(400).json({ error: 'restaurant_id required' });
    const placeholders = ids.map(() => '?').join(',');
    const valid = (await all(`SELECT id FROM restaurants WHERE id IN (${placeholders})`, ids)).map(r => r.id);
    if (!valid.length) return res.status(400).json({ error: 'no valid restaurant' });
    await db.batch(
      valid.map((rid) => ({
        sql: 'INSERT OR IGNORE INTO round_candidates (round_id, restaurant_id, created_at) VALUES (?,?,?)',
        args: [roundId, rid, nowISO()],
      })),
      'write',
    );
    res.json(await currentPayload());
  }));

  // Remove a candidate from an open round (and drop its votes in this round).
  app.delete('/api/rounds/:id/candidates/:rid', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const rid = Number(req.params.rid);
    const round = await get('SELECT * FROM rounds WHERE id=?', [roundId]);
    if (!round) return res.status(404).json({ error: 'round not found' });
    if (round.status !== 'open') return res.status(409).json({ error: 'round not open' });
    const cnt = await get('SELECT COUNT(*) AS c FROM round_candidates WHERE round_id=?', [roundId]);
    if (Number(cnt.c) <= 1) return res.status(409).json({ error: '후보가 최소 1개는 있어야 해요' });
    await db.batch([
      { sql: 'DELETE FROM votes WHERE round_id=? AND restaurant_id=?', args: [roundId, rid] },
      { sql: 'DELETE FROM round_candidates WHERE round_id=? AND restaurant_id=?', args: [roundId, rid] },
    ], 'write');
    res.json(await currentPayload());
  }));

  // Manually end the round now (skips the 11:30 auto-close), computing the
  // winner from current votes just like the cron path.
  app.post('/api/rounds/:id/close', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const round = await get('SELECT * FROM rounds WHERE id=?', [roundId]);
    if (!round) return res.status(404).json({ error: 'round not found' });
    if (round.status !== 'open') return res.status(409).json({ error: 'round not open' });
    res.json({ round: await closeRound(db, roundId, new Date()) });
  }));

  // Reset: archive a round so it drops off the vote tab while staying in
  // history (votes/candidates/ratings are preserved). Used by the "리셋" button.
  app.post('/api/rounds/:id/archive', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const round = await get('SELECT id FROM rounds WHERE id=?', [roundId]);
    if (!round) return res.status(404).json({ error: 'round not found' });
    await run("UPDATE rounds SET status='archived' WHERE id=?", [roundId]);
    res.json({ ok: true });
  }));

  // Hide a round from history without deleting its data (votes/ratings/candidates
  // are retained). Used by the history "삭제" button.
  app.post('/api/rounds/:id/hide', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const round = await get('SELECT id FROM rounds WHERE id=?', [roundId]);
    if (!round) return res.status(404).json({ error: 'round not found' });
    await run('UPDATE rounds SET hidden=1 WHERE id=?', [roundId]);
    res.json({ ok: true });
  }));

  // Hard delete: permanently remove a round and all its data (votes, ratings,
  // candidates). Unrecoverable. Used by the history "완전 삭제" button.
  app.delete('/api/rounds/:id', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const round = await get('SELECT id FROM rounds WHERE id=?', [roundId]);
    if (!round) return res.status(404).json({ error: 'round not found' });
    await db.batch([
      { sql: 'DELETE FROM ratings WHERE round_id=?', args: [roundId] },
      { sql: 'DELETE FROM votes WHERE round_id=?', args: [roundId] },
      { sql: 'DELETE FROM round_candidates WHERE round_id=?', args: [roundId] },
      { sql: 'DELETE FROM rounds WHERE id=?', args: [roundId] },
    ], 'write');
    res.json({ ok: true });
  }));

  app.post('/api/rounds/:id/vote', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const round = await get('SELECT * FROM rounds WHERE id=?', [roundId]);
    if (!round || round.status !== 'open') return res.status(409).json({ error: 'round not open' });
    const { member_id, restaurant_ids, attending } = req.body;
    if (!member_id) return res.status(400).json({ error: 'member_id required' });

    if (attending !== false) {
      const picks = (restaurant_ids || []).map(Number);
      if (picks.length) {
        const cand = new Set(
          (await all('SELECT restaurant_id FROM round_candidates WHERE round_id=?', [roundId]))
            .map((r) => r.restaurant_id),
        );
        if (picks.some((rid) => !cand.has(rid))) {
          return res.status(400).json({ error: 'restaurant not a candidate in this round' });
        }
      }
    }

    const stmts = [{ sql: 'DELETE FROM votes WHERE round_id=? AND member_id=?', args: [roundId, member_id] }];
    if (attending === false) {
      stmts.push({
        sql: 'INSERT INTO votes (round_id, member_id, restaurant_id, attending) VALUES (?,?,NULL,0)',
        args: [roundId, member_id],
      });
    } else {
      for (const rid of (restaurant_ids || [])) {
        stmts.push({
          sql: 'INSERT INTO votes (round_id, member_id, restaurant_id, attending) VALUES (?,?,?,1)',
          args: [roundId, member_id, rid],
        });
      }
    }
    await db.batch(stmts, 'write');
    res.json(await currentPayload(member_id));
  }));

  app.post('/api/restaurants', wrap(async (req, res) => {
    const { name, category, map_url, tags } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    const r = await run(
      'INSERT INTO restaurants (name, category, map_url, tags) VALUES (?,?,?,?)',
      [name, category ?? null, map_url ?? null, normalizeTags(tags)],
    );
    res.json(await get('SELECT * FROM restaurants WHERE id=?', [Number(r.lastInsertRowid)]));
  }));

  app.patch('/api/restaurants/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const existing = await get('SELECT * FROM restaurants WHERE id=?', [id]);
    if (!existing) return res.status(404).json({ error: 'not found' });
    // Update only the fields provided, so a tags-only edit doesn't hide the row
    // and an active-only toggle doesn't wipe tags.
    const sets = [];
    const args = [];
    if ('active' in req.body) { sets.push('active=?'); args.push(req.body.active ? 1 : 0); }
    if ('tags' in req.body) { sets.push('tags=?'); args.push(normalizeTags(req.body.tags)); }
    if ('name' in req.body) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ error: 'name required' });
      sets.push('name=?'); args.push(name);
    }
    if ('category' in req.body) {
      const category = String(req.body.category ?? '').trim();
      sets.push('category=?'); args.push(category || null);
    }
    if ('map_url' in req.body) {
      const mapUrl = String(req.body.map_url ?? '').trim();
      sets.push('map_url=?'); args.push(mapUrl || null);
    }
    if (sets.length) {
      args.push(id);
      await run(`UPDATE restaurants SET ${sets.join(', ')} WHERE id=?`, args);
    }
    res.json(await get('SELECT * FROM restaurants WHERE id=?', [id]));
  }));

  app.get('/api/rounds', wrap(async (req, res) => {
    const rounds = await all(
      `SELECT ro.id, ro.created_at, ro.closed_at, ro.winner_restaurant_id,
              rs.name AS winner_name
       FROM rounds ro
       LEFT JOIN restaurants rs ON rs.id = ro.winner_restaurant_id
       WHERE ro.status IN ('closed','archived') AND COALESCE(ro.hidden,0)=0
       ORDER BY ro.id DESC`,
    );
    const aggRows = await all(
      'SELECT round_id, AVG(rating) AS avg, COUNT(*) AS c FROM ratings GROUP BY round_id',
    );
    const aggById = Object.fromEntries(aggRows.map((a) => [a.round_id, a]));
    // Author-attributed one-line reviews, oldest first, blank comments excluded.
    const commentRows = await all(
      `SELECT ra.round_id, ra.member_id, m.name, m.emoji, ra.rating, ra.comment, ra.created_at
       FROM ratings ra JOIN members m ON m.id = ra.member_id
       WHERE ra.comment IS NOT NULL AND TRIM(ra.comment) <> ''
       ORDER BY ra.created_at`,
    );
    const commentsById = {};
    for (const c of commentRows) {
      (commentsById[c.round_id] ||= []).push({
        member_id: c.member_id, name: c.name, emoji: c.emoji, rating: c.rating, comment: c.comment, created_at: c.created_at,
      });
    }
    res.json(rounds.map((r) => {
      const agg = aggById[r.id];
      return {
        id: r.id,
        created_at: r.created_at,
        closed_at: r.closed_at,
        winner: r.winner_restaurant_id ? { id: r.winner_restaurant_id, name: r.winner_name } : null,
        avg_rating: agg && agg.c ? Math.round(agg.avg * 10) / 10 : null,
        rating_count: agg ? agg.c : 0,
        comments: commentsById[r.id] || [],
      };
    }));
  }));

  app.get('/api/restaurants/:id/history', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const restaurant = await get('SELECT id, name FROM restaurants WHERE id=?', [id]);
    if (!restaurant) return res.status(404).json({ error: 'not found' });
    const visits = await all(
      "SELECT id round_id, closed_at FROM rounds WHERE winner_restaurant_id=? AND status IN ('closed','archived') AND COALESCE(hidden,0)=0 ORDER BY id DESC",
      [id],
    );
    const roundIds = visits.map(v => v.round_id);
    let comments = [];
    let avg = null;
    if (roundIds.length) {
      const placeholders = roundIds.map(() => '?').join(',');
      comments = await all(
        `SELECT member_id, rating, comment, created_at FROM ratings WHERE round_id IN (${placeholders}) ORDER BY created_at DESC`,
        roundIds,
      );
      const a = await get(
        `SELECT AVG(rating) avg, COUNT(*) c FROM ratings WHERE round_id IN (${placeholders})`,
        roundIds,
      );
      avg = a.c ? Math.round(a.avg * 10) / 10 : null;
    }
    res.json({ restaurant, visits, avg_rating: avg, comments });
  }));

  app.post('/api/rounds/:id/ratings', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const { member_id, rating, comment } = req.body;
    if (!member_id) return res.status(400).json({ error: 'member_id required' });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'rating must be 1..5' });
    }
    const round = await get('SELECT * FROM rounds WHERE id=?', [roundId]);
    if (!round) return res.status(404).json({ error: 'round not found' });
    if (round.status !== 'closed' && round.status !== 'archived') {
      return res.status(409).json({ error: 'round not closed' });
    }
    await db.batch([
      { sql: 'DELETE FROM ratings WHERE round_id=? AND member_id=?', args: [roundId, member_id] },
      {
        sql: 'INSERT INTO ratings (round_id, member_id, rating, comment, created_at) VALUES (?,?,?,?,?)',
        args: [roundId, member_id, rating, comment ?? null, nowISO()],
      },
    ], 'write');
    const agg = await get('SELECT AVG(rating) avg, COUNT(*) c FROM ratings WHERE round_id=?', [roundId]);
    const ratings = await all('SELECT member_id, rating, comment, created_at FROM ratings WHERE round_id=? ORDER BY created_at DESC', [roundId]);
    res.json({ avg_rating: agg.c ? Math.round(agg.avg * 10) / 10 : null, ratings });
  }));

  // Delete one member's rating/comment in a round (한줄평 삭제).
  app.delete('/api/rounds/:id/ratings/:mid', wrap(async (req, res) => {
    const roundId = Number(req.params.id);
    const mid = Number(req.params.mid);
    await run('DELETE FROM ratings WHERE round_id=? AND member_id=?', [roundId, mid]);
    res.json({ ok: true });
  }));

  // Auto-close endpoint invoked by the Vercel cron (serverless has no long-lived
  // process for setInterval). Protected by CRON_SECRET, accepted either as
  // `Authorization: Bearer <secret>` (what Vercel Cron sends) or `?secret=<secret>`.
  app.get('/api/cron/close', wrap(async (req, res) => {
    if (cronSecret) {
      const bearer = req.get('authorization') === `Bearer ${cronSecret}`;
      const query = req.query.secret === cronSecret;
      if (!bearer && !query) return res.status(401).json({ error: 'unauthorized' });
    }
    const closed = await runAutoClose(db, new Date(), closeTime);
    res.json({ closed });
  }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || 500; // body-parser의 400/413 유지
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? '서버 오류가 발생했어요' : '잘못된 요청이에요' });
  });

  return app;
}
