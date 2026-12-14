// Create or update the database tables, security rules and reference data (teachers, departments, sections).
// Run with the OWNER connection: DATABASE_OWNER_URL=postgres://... npm run migrate
import { config } from '../server/config.js';
import { initDb, migrate, asSystem, closeDb } from '../server/db.js';
import { seedReference } from '../server/model.js';

if (config.isTest) { console.error('migrate is for production databases. Test mode sets itself up.'); process.exit(1); }
if (!config.db.ownerUrl) { console.error('Set DATABASE_OWNER_URL (the database owner connection) to run migrations.'); process.exit(1); }
await initDb({ test: false, url: config.db.ownerUrl });
await migrate();
await asSystem(q => seedReference(q));
await closeDb();
console.log('Database is up to date.');
