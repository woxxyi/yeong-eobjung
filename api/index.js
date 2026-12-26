import { initDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { parseCloseTime } from '../src/closer.js';

// Cache the initialized app (and its libSQL client) across warm invocations.
// A promise guards against two concurrent cold starts racing on init.
let appPromise;

function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const db = await initDb(); // TURSO_DATABASE_URL / TURSO_AUTH_TOKEN from env
      return createApp(db, {
        openHours: true,
        closeTime: parseCloseTime(process.env.CLOSE_TIME || '11:30'),
        cronSecret: process.env.CRON_SECRET,
      });
    })().catch((err) => {
      appPromise = undefined; // let the next request retry a failed init
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req, res) {
  const app = await getApp();
  return app(req, res);
}
