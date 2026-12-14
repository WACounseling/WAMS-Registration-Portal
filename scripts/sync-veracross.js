// Run the Veracross sync by hand (people, families, classes). Usage: npm run sync
import { initDb, closeDb } from '../server/db.js';
import { syncFromVeracross } from '../server/veracross/sync.js';
await initDb();
try {
  const s = await syncFromVeracross({ by: 'Command line' });
  console.log(JSON.stringify(s, null, 2));
} catch (e) { console.error('Sync failed:', e.message); process.exitCode = 1; }
await closeDb();
