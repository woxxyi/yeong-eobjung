import { initDb } from './db.js';
import { createApp } from './server.js';
import { runAutoClose, parseCloseTime } from './closer.js';

const PORT = process.env.PORT || 3000;
const closeTime = parseCloseTime(process.env.CLOSE_TIME || '11:30');

// url: TURSO_DATABASE_URL (remote) or file:local.db fallback (see src/db.js)
const db = await initDb();
const app = createApp(db, { closeTime, cronSecret: process.env.CRON_SECRET });

// 로컬 개발용 자동 마감: 시작 시 1회 + 1분마다 점검(놓친 마감 보정 포함).
// 서버리스(Vercel)에서는 상시 프로세스가 없으므로 대신 /api/cron/close + Vercel Cron 사용.
await runAutoClose(db, new Date(), closeTime);
setInterval(() => { runAutoClose(db, new Date(), closeTime).catch(console.error); }, 60 * 1000);

app.listen(PORT, () => console.log(`점심 투표 서버: http://localhost:${PORT}`));
