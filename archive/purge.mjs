// Remove a planet (game) from the archive across all tables.
//   node archive/purge.mjs <gameId>
import { openDb, DEFAULT_DB } from './db.mjs';

const TABLES = ['civs', 'terrain', 'turns', 'cities', 'units',
  'territory', 'fog', 'improvements', 'games'];

export function purge(db, gameId) {
  let total = 0;
  for (const t of TABLES) {
    const r = db.prepare(`DELETE FROM ${t} WHERE game_id=?`).run(gameId);
    total += r.changes;
  }
  return total;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const gameId = process.argv[2];
  if (!gameId) { console.error('usage: node archive/purge.mjs <gameId>'); process.exit(1); }
  const db = openDb(process.env.PF_DB || DEFAULT_DB);
  const n = purge(db, gameId);
  console.log(`Purged ${gameId}: ${n} row(s) removed.`);
}
