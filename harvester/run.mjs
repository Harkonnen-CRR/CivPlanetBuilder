// Standalone harvester: tail the Civ Lua.log into the durable archive store.
//   node harvester/run.mjs           continuous watch (default)
//   node harvester/run.mjs --once    ingest current log contents and exit
//
// (The cockpit server can also run this loop in-process via a UI toggle; this
// standalone form is for headless / always-on use.)
// Override paths with env: PF_LOG (the Lua.log), PF_DB (the sqlite store).
import { openDb, DEFAULT_DB } from '../archive/db.mjs';
import { buildReport } from '../archive/report.mjs';
import { createCapture, DEFAULT_LOG } from './capture.mjs';

const db = openDb(process.env.PF_DB || DEFAULT_DB);
const cap = createCapture(db);

if (process.argv.includes('--once')) {
  cap.pollOnce();
  const s = cap.status();
  console.log(`Ingested ${s.records} record(s), ${s.errors} error(s) from\n  ${s.log}\n`);
  console.log(buildReport(db));
  process.exit(0);
}

console.log(`PlanetForge harvester watching:\n  ${DEFAULT_LOG}`);
cap.start();
setInterval(() => {
  const s = cap.status();
  process.stdout.write(`\r${s.records} records ingested (${s.errors} err)   `);
}, 1000);
