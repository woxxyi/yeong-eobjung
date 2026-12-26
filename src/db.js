import { createClient } from '@libsql/client';

// 로컬·첫 배포용 예시 데이터 (실제 명단은 앱에서 관리)
const MEMBERS = Array.from({ length: 10 }, (_, i) => `팀원${i + 1}`);
// distinct default profile emojis, assigned to members in id order (no insects)
const DEFAULT_EMOJIS = [
  '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
  '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🦆', '🦉', '🐺',
  '🦄', '🐢', '🐙', '🐬', '🐳', '🦈', '🦓', '🦒', '🦔', '🦝',
];
const RESTAURANTS = Array.from({ length: 6 }, (_, i) => [
  `예시식당${i + 1}`, '한식', `https://map.naver.com/p/search/예시식당${i + 1}`,
]);

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    emoji TEXT
  );
  CREATE TABLE IF NOT EXISTS restaurants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT,
    map_url TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    tags TEXT
  );
  CREATE TABLE IF NOT EXISTS rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    closed_at TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    winner_restaurant_id INTEGER REFERENCES restaurants(id),
    hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id INTEGER NOT NULL REFERENCES rounds(id),
    member_id INTEGER NOT NULL REFERENCES members(id),
    restaurant_id INTEGER REFERENCES restaurants(id),
    attending INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id INTEGER NOT NULL REFERENCES rounds(id),
    member_id INTEGER NOT NULL REFERENCES members(id),
    rating INTEGER NOT NULL,
    comment TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS round_candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id INTEGER NOT NULL REFERENCES rounds(id),
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
    created_at TEXT NOT NULL,
    UNIQUE(round_id, restaurant_id)
  );
`;

// Create a libSQL client and ensure schema + seed data exist.
//   url:       env TURSO_DATABASE_URL, else `file:local.db` for local dev.
//              Tests pass ':memory:' for an isolated in-memory database.
//   authToken: env TURSO_AUTH_TOKEN (required for remote Turso; unused for file:/:memory:).
// Idempotent: safe to call on every serverless cold start — schema uses
// CREATE TABLE IF NOT EXISTS and seeding only runs when members is empty.
export async function initDb(
  url = process.env.TURSO_DATABASE_URL || 'file:local.db',
  authToken = process.env.TURSO_AUTH_TOKEN,
) {
  const client = createClient(authToken ? { url, authToken } : { url });

  await client.executeMultiple(SCHEMA);

  // Migration for pre-existing databases (local file / Turso) created before
  // the tags column existed: add it if missing. New DBs already have it via SCHEMA.
  const cols = (await client.execute('PRAGMA table_info(restaurants)')).rows.map((r) => r.name);
  if (!cols.includes('tags')) {
    await client.execute('ALTER TABLE restaurants ADD COLUMN tags TEXT');
  }
  const roundCols = (await client.execute('PRAGMA table_info(rounds)')).rows.map((r) => r.name);
  if (!roundCols.includes('hidden')) {
    await client.execute('ALTER TABLE rounds ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
  }
  // Migration: add per-member profile emoji, and seed fun defaults for rows
  // still lacking one (covers pre-existing local/Turso DBs).
  const memberCols = (await client.execute('PRAGMA table_info(members)')).rows.map((r) => r.name);
  if (!memberCols.includes('emoji')) {
    await client.execute('ALTER TABLE members ADD COLUMN emoji TEXT');
  }
  const noEmoji = (await client.execute(
    "SELECT id FROM members WHERE emoji IS NULL OR emoji='' ORDER BY id",
  )).rows;
  if (noEmoji.length) {
    await client.batch(
      noEmoji.map((m, i) => ({
        sql: 'UPDATE members SET emoji=? WHERE id=?',
        args: [DEFAULT_EMOJIS[i % DEFAULT_EMOJIS.length], m.id],
      })),
      'write',
    );
  }

  const { rows } = await client.execute('SELECT COUNT(*) AS c FROM members');
  if (Number(rows[0].c) === 0) {
    await client.batch(
      [
        ...MEMBERS.map((name) => ({
          sql: 'INSERT INTO members (name) VALUES (?)',
          args: [name],
        })),
        ...RESTAURANTS.map((r) => ({
          sql: 'INSERT INTO restaurants (name, category, map_url) VALUES (?, ?, ?)',
          args: r,
        })),
      ],
      'write',
    );
  }

  return client;
}
