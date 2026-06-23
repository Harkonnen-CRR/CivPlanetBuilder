// Export a captured game from the archive into the renderer's timeline format,
// extended with a per-frame fog mask. Decodes the row-encoded terrain/territory/
// fog layers and flips Y so north is up (Civ stores y=0 at the south edge).
import { openDb, DEFAULT_DB } from './db.mjs';

// human gets amber; others a distinct palette assigned by player id
const HUMAN_COLOR = '#e8a33d';
const PALETTE = ['#3fb6a8', '#c8453a', '#8b6fc4', '#5a9e5a', '#4a6fa5', '#d98a3d',
  '#c45c9c', '#6fae3f', '#b0473f', '#3f86c4', '#9c6f3f', '#7a7acc', '#cc7a7a'];

// ownership char -> civ id: '.' unowned, 0-9, a..l = 10..21
function ownerVal(ch) {
  if (ch === '.') return -1;
  const c = ch.charCodeAt(0);
  if (c >= 48 && c <= 57) return c - 48;
  return 10 + (c - 97);
}

// build a W*H Int array from row records {y,row}, flipping Y, via a per-char map
function decodeRows(rows, W, H, fill, mapChar) {
  const arr = new Array(W * H).fill(fill);
  for (const r of rows) {
    const yy = H - 1 - r.y;                 // flip: archive south(0) -> image bottom
    const base = yy * W;
    const s = r.row;
    for (let x = 0; x < W && x < s.length; x++) arr[base + x] = mapChar(s[x]);
  }
  return arr;
}

export function listGames(db) {
  return db.prepare(
    `SELECT g.game_id, g.name, g.status, g.width, g.height, g.max_branch, g.last_seen,
       (SELECT COUNT(*) FROM turns t WHERE t.game_id = g.game_id) AS turns,
       (SELECT MAX(turn)  FROM turns t WHERE t.game_id = g.game_id) AS maxTurn,
       (SELECT name FROM civs c WHERE c.game_id = g.game_id AND c.human = 1 LIMIT 1) AS human
     FROM games g ORDER BY g.last_seen DESC`).all();
}

export function exportTimeline(db, gameId, branch = 0) {
  const game = db.prepare(`SELECT * FROM games WHERE game_id=?`).get(gameId);
  if (!game) throw new Error(`no such game: ${gameId}`);
  const W = game.width, H = game.height;

  const civRows = db.prepare(
    `SELECT player_id, name, human FROM civs WHERE game_id=? ORDER BY player_id`).all(gameId);
  const civs = civRows.map((c, i) => ({
    id: c.player_id,
    name: c.name || `Player ${c.player_id}`,
    color: c.human ? HUMAN_COLOR : PALETTE[i % PALETTE.length],
    you: !!c.human,
  }));

  const terrain = decodeRows(
    db.prepare(`SELECT y, row FROM terrain WHERE game_id=?`).all(gameId),
    W, H, 0, (ch) => ch.charCodeAt(0) - 48);

  const turns = db.prepare(
    `SELECT turn, year FROM turns WHERE game_id=? AND branch=? ORDER BY turn`)
    .all(gameId, branch);

  const terrByTurn = db.prepare(
    `SELECT y, row FROM territory WHERE game_id=? AND branch=? AND turn=? ORDER BY y`);
  const fogByTurn = db.prepare(
    `SELECT y, row FROM fog WHERE game_id=? AND branch=? AND turn=? ORDER BY y`);
  const unitsByTurn = db.prepare(
    `SELECT owner, ut, x, y, hp, dom FROM units WHERE game_id=? AND branch=? AND turn=?`);

  let prevOwners = new Array(W * H).fill(-1);
  let prevFog = new Array(W * H).fill(0);
  const frames = turns.map((t) => {
    const oRows = terrByTurn.all(gameId, branch, t.turn);
    const fRows = fogByTurn.all(gameId, branch, t.turn);
    const owners = oRows.length ? decodeRows(oRows, W, H, -1, ownerVal) : prevOwners;
    const fog = fRows.length ? decodeRows(fRows, W, H, 0, (ch) => ch.charCodeAt(0) - 48) : prevFog;
    prevOwners = owners; prevFog = fog;
    const units = unitsByTurn.all(gameId, branch, t.turn).map((u) => ({
      owner: u.owner, ut: u.ut, x: u.x, y: H - 1 - u.y, hp: u.hp, dom: u.dom,
    }));
    return { turn: t.turn, year: t.year, owners, fog, units };
  });

  // roads: real route tiles (route 0=road, 1=rail), earliest appearance, Y-flipped
  const roads = db.prepare(
    `SELECT x, y, MIN(turn) AS t, MAX(route) AS route FROM improvements
     WHERE game_id=? AND branch=? AND route>=0 GROUP BY x, y`).all(gameId, branch)
    .map((r) => ({ turn: r.t, x: r.x, y: H - 1 - r.y, route: r.route }));

  // landmarks: one per city at its founding (earliest) turn
  const cityRows = db.prepare(
    `SELECT owner, city_id, name, x, y, cap, MIN(turn) AS t
     FROM cities WHERE game_id=? AND branch=? GROUP BY owner, city_id`)
    .all(gameId, branch);
  const landmarks = cityRows.map((c) => ({
    turn: c.t, x: c.x, y: H - 1 - c.y, type: 'city',
    civ: c.owner, name: c.name || '', cap: !!c.cap,
  }));

  // monumental improvements -> landmarks (Great Person works etc.)
  const GP = {
    IMPROVEMENT_ACADEMY: 'academy', IMPROVEMENT_CITADEL: 'citadel',
    IMPROVEMENT_MANUFACTORY: 'manufactory', IMPROVEMENT_CUSTOMS_HOUSE: 'customs',
    IMPROVEMENT_HOLY_SITE: 'holy-site', IMPROVEMENT_LANDMARK: 'landmark',
  };
  const impRows = db.prepare(
    `SELECT x, y, imp, MIN(turn) AS t FROM improvements
     WHERE game_id=? AND branch=? AND imp IN (${Object.keys(GP).map(() => '?').join(',')})
     GROUP BY x, y, imp`).all(gameId, branch, ...Object.keys(GP));
  for (const r of impRows) {
    landmarks.push({ turn: r.t, x: r.x, y: H - 1 - r.y, type: GP[r.imp], civ: -1, name: '' });
  }

  return {
    name: game.name || `Planet ${gameId}`,
    gameId, branch,
    grid: { width: W, height: H, wrapX: !!game.wrap_x },
    civs, terrain, frames, landmarks, roads,
    status: game.status,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(process.env.PF_DB || DEFAULT_DB);
  const gameId = process.argv[2] || listGames(db)[0]?.game_id;
  const t = exportTimeline(db, gameId);
  console.log(JSON.stringify({
    name: t.name, grid: t.grid, civs: t.civs.length,
    frames: t.frames.length, terrainLen: t.terrain.length,
    landmarks: t.landmarks.length,
    lastFrameYear: t.frames.at(-1)?.year,
  }, null, 2));
}
