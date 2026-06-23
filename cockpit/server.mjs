// PlanetForge cockpit server: serves the live viewer and the archive API.
//   node cockpit/server.mjs        then open http://localhost:7838
// The viewer polls /api/timeline so the planet updates live as you play.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, DEFAULT_DB } from '../archive/db.mjs';
import { exportTimeline, listGames } from '../archive/exporter.mjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PF_PORT || 7838;
const db = openDb(process.env.PF_DB || DEFAULT_DB);

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname === '/api/games') {
      return json(res, 200, listGames(db));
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
});
