// PlanetForge cockpit server: serves the live viewer and the archive API.
//   node cockpit/server.mjs        then open http://localhost:7838
// The viewer polls /api/timeline so the planet updates live as you play.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openDb, DEFAULT_DB } from '../archive/db.mjs';
import { exportTimeline, listGames } from '../archive/exporter.mjs';
import { purge } from '../archive/purge.mjs';
import { buildChronicle } from '../archive/chronicle.mjs';
import { deriveEvents } from '../archive/events.mjs';
import { createCapture } from '../harvester/capture.mjs';

const execFileP = promisify(execFile);
const CMD = '/mnt/c/Windows/System32/cmd.exe';
const TASKLIST = '/mnt/c/Windows/System32/tasklist.exe';

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dir, '..');
const PORT = process.env.PF_PORT || 7838;
const db = openDb(process.env.PF_DB || DEFAULT_DB);

const setStatus = db.prepare(`UPDATE games SET status=?, name=COALESCE(?, name) WHERE game_id=?`);
const getGame = db.prepare(`SELECT name, status FROM games WHERE game_id=?`);

// --- open the Windows browser when the mod loads (debounced) ---
const AUTO_OPEN = process.env.PF_AUTOOPEN !== '0';
let lastOpen = 0;
function openCockpit() {
  if (!AUTO_OPEN || Date.now() - lastOpen < 60000) return;
  lastOpen = Date.now();
  try { spawn(CMD, ['/c', 'start', '', `http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).unref(); }
  catch { /* ignore */ }
}

// --- watch the Civ process so we can prompt to save on close ---
let civRunning = false, civClosedAt = 0;
async function pollCiv() {
  try {
    const { stdout } = await execFileP(TASKLIST, ['/fo', 'csv', '/nh']);
    const running = /"Civ[^"]*\.exe"/i.test(stdout);
    if (civRunning && !running) civClosedAt = Date.now();   // running -> closed
    civRunning = running;
  } catch { /* tasklist unavailable; leave state */ }
}
setInterval(pollCiv, 5000); pollCiv();

// capture runs in-process; on by default so just launching the cockpit captures
const capture = createCapture(db, undefined, { onBoot: openCockpit });
capture.start();
const capState = () => ({ ...capture.status(), civRunning, civClosedAt });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const slugify = (s) => String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'world';

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let s = ''; req.on('data', (d) => (s += d));
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); } });
  });
}

// write a finished planet to planets/<slug>/ (timeline, events, chronicle, snapshot)
async function writePlanet(game, name, snapshotDataUrl, types) {
  deriveEvents(db, game, 0);                          // recompute the derived history
  const tl = exportTimeline(db, game);
  tl.name = name;
  const dir = join(ROOT, 'planets', slugify(name));
  await mkdir(join(dir, 'snapshots'), { recursive: true });
  await writeFile(join(dir, 'timeline.json'), JSON.stringify(tl));
  await writeFile(join(dir, 'chronicle.md'), buildChronicle(db, game, 0, { types }));
  const events = db.prepare(`SELECT turn, year, type, severity, x, y, civs, data FROM events
    WHERE game_id=? AND branch=0 ORDER BY turn, id`).all(game)
    .map((e) => ({ ...e, civs: JSON.parse(e.civs || '[]'), data: e.data ? JSON.parse(e.data) : null }));
  await writeFile(join(dir, 'events.json'), JSON.stringify(events, null, 2));  // all events, typed
  const last = tl.frames.at(-1);
  await writeFile(join(dir, 'world.json'), JSON.stringify({
    name, gameId: game, status: 'completed',
    grid: tl.grid, civs: tl.civs.length, turns: tl.frames.length,
    yearStart: tl.frames[0]?.year, yearEnd: last?.year,
    completedAt: new Date().toISOString(),
  }, null, 2));
  if (snapshotDataUrl && snapshotDataUrl.startsWith('data:image/png;base64,')) {
    await writeFile(join(dir, 'snapshots', 'hero.png'),
      Buffer.from(snapshotDataUrl.split(',')[1], 'base64'));
  }
  return dir;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (url.pathname === '/api/capture' && req.method === 'GET') {
      return json(res, 200, capState());
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      if (url.pathname === '/api/capture') {                // toggle capture mode
        if (body.on === false) capture.stop(); else capture.start();
        return json(res, 200, capState());
      }
      if (url.pathname === '/api/delete') {                 // delete a world (+ its folder if exported)
        const g = getGame.get(body.game);
        const rows = purge(db, body.game);
        if (g && g.status === 'completed' && g.name) {
          await rm(join(ROOT, 'planets', slugify(g.name)), { recursive: true, force: true });
        }
        return json(res, 200, { ok: true, game: body.game, rows });
      }
      if (url.pathname === '/api/designate') {              // mark this run as the keeper
        setStatus.run('designated', null, body.game);
        return json(res, 200, { ok: true, game: body.game, status: 'designated' });
      }
      if (url.pathname === '/api/clear-others') {           // purge other throwaway rerolls
        const others = listGames(db).filter((g) => g.status === 'capturing' && g.game_id !== body.keep);
        let rows = 0; for (const g of others) rows += purge(db, g.game_id);
        return json(res, 200, { ok: true, cleared: others.length, rows });
      }
      if (url.pathname === '/api/complete') {               // finalise + export planet folder
        if (!body.name) return json(res, 400, { error: 'name required' });
        setStatus.run('completed', body.name, body.game);
        const dir = await writePlanet(body.game, body.name, body.snapshot, body.eventTypes);
        return json(res, 200, { ok: true, game: body.game, dir });
      }
      if (url.pathname === '/api/events/derive') {          // recompute the history
        const n = deriveEvents(db, body.game, body.branch || 0);
        return json(res, 200, { ok: true, count: n });
      }
      return json(res, 404, { error: 'unknown endpoint' });
    }

    if (url.pathname === '/api/games') {
      return json(res, 200, listGames(db));
    }
    if (url.pathname === '/api/events') {                   // derived history for a game
      let game = url.searchParams.get('game');
      const branch = Number(url.searchParams.get('branch') || 0);
      if (!game) { const g = listGames(db)[0]; if (!g) return json(res, 200, []); game = g.game_id; }
      const rows = db.prepare(`SELECT turn, year, type, severity, x, y, civs, data FROM events
        WHERE game_id=? AND branch=? ORDER BY turn, id`).all(game, branch)
        .map((e) => ({ ...e, civs: JSON.parse(e.civs || '[]'), data: e.data ? JSON.parse(e.data) : null }));
      return json(res, 200, rows);
    }
    if (url.pathname === '/api/timeline') {
      let game = url.searchParams.get('game');
      const branch = Number(url.searchParams.get('branch') || 0);
      if (!game) { const g = listGames(db)[0]; if (!g) return json(res, 404, { error: 'archive empty' }); game = g.game_id; }
      return json(res, 200, exportTimeline(db, game, branch));
    }
    // static
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const path = join(__dir, 'renderer', file);
    const body = await readFile(path);
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    if (e.code === 'ENOENT') { res.writeHead(404); res.end('not found'); }
    else { res.writeHead(500); res.end(String(e.message)); }
  }
});

server.listen(PORT, () => {
  console.log(`PlanetForge cockpit: http://localhost:${PORT}`);
  console.log(`  archive: ${process.env.PF_DB || DEFAULT_DB}`);
  console.log(`  capture: ON (watching ${capture.status().log})`);
});
