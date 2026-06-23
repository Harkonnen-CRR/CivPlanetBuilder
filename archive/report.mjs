// Archive report: summarise captured planets (seeds the "report/search" surface).
import { openDb, DEFAULT_DB } from './db.mjs';

export function buildReport(db) {
  const games = db.prepare(`SELECT * FROM games ORDER BY last_seen DESC`).all();
  if (!games.length) return 'Archive empty -- no planets captured yet.';
  const out = [`PlanetForge archive -- ${games.length} planet(s)\n`];
  const count = (t, g, where = '') =>
    db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE game_id=?${where}`).get(g).c;
  for (const g of games) {
    const human = db.prepare(
      `SELECT name FROM civs WHERE game_id=? AND human=1`).get(g.game_id);
    const tr = db.prepare(
      `SELECT MIN(turn) a, MAX(turn) z, MIN(year) y0, MAX(year) y1
       FROM turns WHERE game_id=?`).get(g.game_id);
    out.push(
      `- ${g.name || '(unnamed)'}  [${g.game_id}]\n` +
      `    status=${g.status}  branches=${g.max_branch}  ${g.width}x${g.height}` +
      `  human=${human ? human.name : '?'}\n` +
      `    turns ${tr.a ?? '-'}..${tr.z ?? '-'}  years ${tr.y0 ?? '-'}..${tr.y1 ?? '-'}\n` +
      `    civs=${count('civs', g.game_id)}  turns=${count('turns', g.game_id)}` +
      `  cities=${count('cities', g.game_id)}  units=${count('units', g.game_id)}` +
      `  terr=${count('territory', g.game_id)}  imp=${count('improvements', g.game_id)}` +
      `  terrain_rows=${count('terrain', g.game_id)}`);
  }
  return out.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(process.env.PF_DB || DEFAULT_DB);
  console.log(buildReport(db));
}
