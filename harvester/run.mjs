// PlanetForge harvester: tail the Civ Lua.log into the durable archive store.
//   node harvester/run.mjs           continuous watch (default)
//   node harvester/run.mjs --once    ingest current log contents and exit
//
// Override paths with env: PF_LOG (the Lua.log), PF_DB (the sqlite store).
import { openDb, DEFAULT_DB } from '../archive/db.mjs';
import { createIngest } from '../archive/ingest.mjs';
import { buildReport } from '../archive/report.mjs';
import { createTail } from './tail.mjs';

const DEFAULT_LOG =
  "/mnt/c/Users/mpste/OneDrive/Documents/My Games/Sid Meier's Civilization 5/Logs/Lua.log";
const LOG = process.env.PF_LOG || DEFAULT_LOG;
const DB = process.env.PF_DB || DEFAULT_DB;
const once = process.argv.includes('--once');

const db = openDb(DB);
const ingest = createIngest(db);

let records = 0, errors = 0;
function onLine(line) {
  const i = line.indexOf('PFLOG {');
  if (i < 0) return;                       // skip BOOT/ERR/non-PFLOG lines
  let rec;
  try { rec = JSON.parse(line.slice(i + 6)); }
  catch { errors++; return; }
  try { ingest.handle(rec); records++; }
  catch (e) { errors++; if (errors <= 5) console.error('ingest error:', e.message); }
}

const tail = createTail(LOG, onLine, () => ingest.resetCursors());

if (once) {
  tail.poll();
  console.log(`Ingested ${records} record(s), ${errors} error(s) from\n  ${LOG}\n`);
  console.log(buildReport(db));
  process.exit(0);
}

console.log(`PlanetForge harvester watching:\n  ${LOG}\n  -> ${DB}`);
tail.poll();
setInterval(() => {
  const before = records;
  tail.poll();
  if (records !== before) {
    process.stdout.write(`\r${records} records ingested (${errors} err)   `);
  }
}, 1000);
