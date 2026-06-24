// Derive a typed history of events from the raw archive. Idempotent: wipes and
// rebuilds a game's events, so it can be re-run as the logic improves.
//
//   node archive/events.mjs <gameId> [branch]
//
// Event types: battle, city_founded, city_captured, city_razed, era_advance,
// war_declared, peace, tech_unlocked, ruins_found, dig_excavated.
import { openDb, DEFAULT_DB } from './db.mjs';

// tunable thresholds
const CFG = {
  CLUSTER_R: 2,        // tiles: deaths within this radius are one battle
  BATTLE: 3,           // casualties >= this => "battle"
  MAJOR: 6,            // casualties >= this => "major_battle"
  LOPSIDED_MIN: 4,     // one side losing >= this ...
  LOPSIDED_FRAC: 0.6,  // ... and >= this fraction of all losses => "major_defeat"
};

const cheb = (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy));

export function deriveEvents(db, gameId, branch = 0) {
  const q = (sql) => db.prepare(sql);
  const years = new Map(
    q(`SELECT turn, year FROM turns WHERE game_id=? AND branch=?`).all(gameId, branch)
      .map((r) => [r.turn, r.year]));
  const yearOf = (t) => (years.has(t) ? years.get(t) : null);

  const out = [];
  const add = (type, turn, { x = null, y = null, civs = [], severity = null, data = null }) =>
    out.push({ type, turn, year: yearOf(turn), x, y, civs: JSON.stringify(civs),
      severity, data: data ? JSON.stringify(data) : null });

  // group rows by turn helper
  const byTurn = (rows) => {
    const m = new Map();
    for (const r of rows) { if (!m.has(r.turn)) m.set(r.turn, []); m.get(r.turn).push(r); }
    return m;
  };
  const sortedKeys = (m) => [...m.keys()].sort((a, b) => a - b);

  // ---------- COMBAT: clashes (HP loss) + battles (deaths), clustered ----------
  // Owner classification: majors (civs) + minors/barbarians (minors table, present
  // once barbarian/city-state capture is on; empty for older games).
  const minors = new Map(q(`SELECT id, name, barb FROM minors WHERE game_id=?`).all(gameId).map((r) => [r.id, { name: r.name, barb: !!r.barb }]));
  const isBarb = (id) => !!minors.get(id)?.barb;

  const unitsByTurn = byTurn(
    q(`SELECT turn, owner, unit_id, ut, x, y, hp FROM units WHERE game_id=? AND branch=? ORDER BY turn`)
      .all(gameId, branch));
  const uTurns = sortedKeys(unitsByTurn);
  for (let i = 1; i < uTurns.length; i++) {
    const prev = unitsByTurn.get(uTurns[i - 1]);
    const cur = unitsByTurn.get(uTurns[i]);
    const t = uTurns[i];
    const curByKey = new Map(cur.map((u) => [u.owner + ':' + u.unit_id, u]));
    const curTiles = new Set(cur.map((u) => u.owner + '@' + u.x + ',' + u.y));

    // a "hit" is a death (unit gone) or a wound (hp dropped, survived)
    const hits = [];
    for (const u of prev) {
      const cu = curByKey.get(u.owner + ':' + u.unit_id);
      if (!cu) {                                                      // gone
        if (curTiles.has(u.owner + '@' + u.x + ',' + u.y)) continue;  // upgraded in place
        const enemyAdj = prev.some((o) => o.owner !== u.owner && cheb(o.x - u.x, o.y - u.y) <= 1);
        if (u.hp < 100 || enemyAdj)
          hits.push({ kind: 'death', owner: u.owner, ut: u.ut, x: u.x, y: u.y, hpFrom: u.hp, hpTo: 0 });
      } else if (cu.hp < u.hp) {                                      // wounded but survived
        hits.push({ kind: 'wound', owner: u.owner, ut: u.ut, x: cu.x, y: cu.y, hpFrom: u.hp, hpTo: cu.hp });
      }
    }
    if (!hits.length) continue;

    const clusters = [];
    for (const h of hits) {
      const c = clusters.find((cl) => cl.some((m) => cheb(m.x - h.x, m.y - h.y) <= CFG.CLUSTER_R));
      if (c) c.push(h); else clusters.push([h]);
    }
    for (const cl of clusters) {
      const deaths = cl.filter((h) => h.kind === 'death');
      const wounds = cl.filter((h) => h.kind === 'wound');
      const loss = {};
      for (const d of deaths) loss[d.owner] = (loss[d.owner] || 0) + 1;
      const sufferers = new Set(cl.map((h) => h.owner));
      const involved = new Set(sufferers);
      for (const o of prev) if (cl.some((m) => cheb(o.x - m.x, o.y - m.y) <= 2)) involved.add(o.owner);
      const total = deaths.length;
      const cx = Math.round(cl.reduce((s, h) => s + h.x, 0) / cl.length);
      const cy = Math.round(cl.reduce((s, h) => s + h.y, 0) / cl.length);
      const opponents = [...involved].filter((id) => !sufferers.has(id));
      const raid = opponents.some(isBarb) || (opponents.length === 0 && sufferers.size === 1); // barbarian or unattributed lone wounds
      // heroism: a unit that fought on at low health (ended very low, or was already badly wounded)
      const heroHit = cl.find((h) => h.kind === 'wound' && (h.hpTo < 35 || h.hpFrom < 55));
      const worst = Object.entries(loss).sort((a, b) => b[1] - a[1])[0];
      let severity;
      if (total === 0) severity = 'clash';
      else if (total >= CFG.MAJOR && worst[1] >= CFG.LOPSIDED_MIN && worst[1] >= CFG.LOPSIDED_FRAC * total) severity = 'major_defeat';
      else if (total >= CFG.MAJOR) severity = 'major_battle';
      else if (total >= CFG.BATTLE) severity = 'battle';
      else severity = 'skirmish';
      const defeated = worst ? Number(worst[0]) : null;
      const victor = [...involved].find((c) => c !== defeated && !sufferers.has(c)) ?? null;
      add('battle', t, { x: cx, y: cy, civs: [...involved], severity, data: {
        casualties: loss, total, wounded: wounds.length, defeated, victor,
        sufferers: [...sufferers], raid, heroic: !!heroHit, heroicCiv: heroHit ? heroHit.owner : null } });
    }
  }

  // ---------- CITY events (founded / captured / razed) ----------
  const cityByTurn = byTurn(
    q(`SELECT turn, owner, name, x, y FROM cities WHERE game_id=? AND branch=? ORDER BY turn`)
      .all(gameId, branch));
  const cTurns = sortedKeys(cityByTurn);
  const cityMap = (turn) => {
    const m = new Map();
    for (const c of cityByTurn.get(turn)) m.set(c.x + ',' + c.y, c);
    return m;
  };
  for (let i = 0; i < cTurns.length; i++) {
    const cur = cityMap(cTurns[i]);
    const prev = i ? cityMap(cTurns[i - 1]) : new Map();
    for (const [pos, c] of cur) {
      const before = prev.get(pos);
      if (!before) {
        if (i === 0) continue;                                       // baseline, not an event
        add('city_founded', cTurns[i], { x: c.x, y: c.y, civs: [c.owner], data: { name: c.name } });
      } else if (before.owner !== c.owner) {
        add('city_captured', cTurns[i], { x: c.x, y: c.y, civs: [c.owner, before.owner],
          data: { name: c.name, from: before.owner, to: c.owner } });
      }
    }
    for (const [pos, c] of prev) if (!cur.has(pos))
      add('city_razed', cTurns[i], { x: c.x, y: c.y, civs: [c.owner], data: { name: c.name } });
  }

  // ---------- ERA advances ----------
  const eraByTurn = byTurn(q(`SELECT turn, civ, era FROM eras WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const eTurns = sortedKeys(eraByTurn);
  const eraMap = (turn) => new Map(eraByTurn.get(turn).map((r) => [r.civ, r.era]));
  for (let i = 1; i < eTurns.length; i++) {
    const cur = eraMap(eTurns[i]), prev = eraMap(eTurns[i - 1]);
    for (const [civ, era] of cur) if ((prev.get(civ) ?? era) < era)
      add('era_advance', eTurns[i], { civs: [civ], data: { era } });
  }

  // ---------- WARS (declared / peace) ----------
  const warByTurn = byTurn(q(`SELECT turn, a, b FROM wars WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const wTurns = sortedKeys(warByTurn);
  const warSet = (turn) => new Set(warByTurn.get(turn).map((r) => r.a + ',' + r.b));
  for (let i = 1; i < wTurns.length; i++) {
    const cur = warSet(wTurns[i]), prev = warSet(wTurns[i - 1]);
    for (const pair of cur) if (!prev.has(pair)) { const [a, b] = pair.split(',').map(Number); add('war_declared', wTurns[i], { civs: [a, b] }); }
    for (const pair of prev) if (!cur.has(pair)) { const [a, b] = pair.split(',').map(Number); add('peace', wTurns[i], { civs: [a, b] }); }
  }

  // ---------- TECH unlocks ----------
  const techName = new Map(q(`SELECT tech_id, type FROM technames WHERE game_id=?`).all(gameId).map((r) => [r.tech_id, r.type]));
  const techByTurn = byTurn(q(`SELECT turn, civ, ids FROM techs WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const tTurns = sortedKeys(techByTurn);
  const techMap = (turn) => { const m = new Map(); for (const r of techByTurn.get(turn)) m.set(r.civ, new Set((r.ids || '').split(',').filter(Boolean).map(Number))); return m; };
  for (let i = 1; i < tTurns.length; i++) {
    const cur = techMap(tTurns[i]), prev = techMap(tTurns[i - 1]);
    for (const [civ, ids] of cur) {
      const before = prev.get(civ) || new Set();
      for (const id of ids) if (!before.has(id))
        add('tech_unlocked', tTurns[i], { civs: [civ], data: { tech: techName.get(id) || ('TECH#' + id) } });
    }
  }

  // ---------- RUINS found & DIG excavated (from improvement diffs + nearby units) ----------
  const impRows = q(`SELECT turn, x, y, imp FROM improvements WHERE game_id=? AND branch=?
    AND imp IN ('IMPROVEMENT_GOODY_HUT','IMPROVEMENT_LANDMARK') ORDER BY turn`).all(gameId, branch);
  const impByTurn = byTurn(impRows);
  const impTurns = sortedKeys(impByTurn);
  const setOf = (turn, type) => new Set(impByTurn.get(turn).filter((r) => r.imp === type).map((r) => r.x + ',' + r.y));
  const finderAt = (turn, x, y) => {                   // a unit on/adjacent to the tile that turn
    const us = unitsByTurn.get(turn) || [];
    const u = us.find((o) => cheb(o.x - x, o.y - y) <= 1);
    return u ? u.owner : null;
  };
  for (let i = 1; i < impTurns.length; i++) {
    const t = impTurns[i];
    const huts = setOf(t, 'IMPROVEMENT_GOODY_HUT'), pHuts = setOf(impTurns[i - 1], 'IMPROVEMENT_GOODY_HUT');
    for (const pos of pHuts) if (!huts.has(pos)) {     // a hut vanished -> popped
      const [x, y] = pos.split(',').map(Number);
      const civ = finderAt(t, x, y);
      if (civ != null) add('ruins_found', t, { x, y, civs: [civ] });
    }
    const lms = setOf(t, 'IMPROVEMENT_LANDMARK'), pLms = setOf(impTurns[i - 1], 'IMPROVEMENT_LANDMARK');
    for (const pos of lms) if (!pLms.has(pos)) {        // a Landmark appeared -> dig excavated
      const [x, y] = pos.split(',').map(Number);
      const civ = finderAt(t, x, y);
      add('dig_excavated', t, { x, y, civs: civ != null ? [civ] : [] });
    }
  }

  // ---------- NATURAL WONDER discovery (first turn the human's view reveals it) ----------
  const human = q(`SELECT player_id FROM civs WHERE game_id=? AND human=1 LIMIT 1`).get(gameId);
  const nws = q(`SELECT x, y, feature FROM nwonders WHERE game_id=?`).all(gameId);
  if (human && nws.length) {
    const fogRows = q(`SELECT turn, y, row FROM fog WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch);
    const fogTY = new Map();                       // turn -> Map(y -> row)
    for (const r of fogRows) { if (!fogTY.has(r.turn)) fogTY.set(r.turn, new Map()); fogTY.get(r.turn).set(r.y, r.row); }
    const fTurns = sortedKeys(fogTY);
    for (const nw of nws) {
      for (const t of fTurns) {
        const row = fogTY.get(t).get(nw.y);
        if (row && row[nw.x] && row[nw.x] !== '0') {
          add('wonder_discovered', t, { x: nw.x, y: nw.y, civs: [human.player_id], data: { feature: nw.feature } });
          break;
        }
      }
    }
  }

  // ---------- GREAT PEOPLE / GREAT GENERALS (great-person unit types appearing) ----------
  const GP = new Set(['UNIT_SCIENTIST', 'UNIT_ENGINEER', 'UNIT_MERCHANT', 'UNIT_ARTIST',
    'UNIT_WRITER', 'UNIT_MUSICIAN', 'UNIT_PROPHET', 'UNIT_GREAT_GENERAL', 'UNIT_GREAT_ADMIRAL', 'UNIT_GREAT_DIPLOMAT']);
  const seenGP = new Set();
  for (const t of uTurns) for (const u of unitsByTurn.get(t)) {
    if (!GP.has(u.ut)) continue;
    const key = u.owner + ':' + u.unit_id;
    if (seenGP.has(key)) continue;
    seenGP.add(key);
    const gen = u.ut === 'UNIT_GREAT_GENERAL' || u.ut === 'UNIT_GREAT_ADMIRAL';
    add(gen ? 'great_general_born' : 'great_person_born', t, { x: u.x, y: u.y, civs: [u.owner], data: { unit: u.ut } });
  }

  // ---------- CITY growth milestones ----------
  const MILES = [5, 10, 15, 20, 25];
  const cityPeak = new Map();
  for (const r of q(`SELECT turn, owner, name, x, y, pop FROM cities WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch)) {
    const key = r.x + ',' + r.y; let prev = cityPeak.get(key) || 0;
    for (const m of MILES) if (r.pop >= m && m > prev) { add('city_milestone', r.turn, { x: r.x, y: r.y, civs: [r.owner], data: { pop: m, name: r.name } }); prev = m; }
    cityPeak.set(key, prev);
  }

  // ---------- FIRST CONTACT (met diff) ----------
  const metByTurn = byTurn(q(`SELECT turn, a, b FROM met WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const mTurns = sortedKeys(metByTurn);
  const metSet = (t) => new Set(metByTurn.get(t).map((r) => r.a + ',' + r.b));
  for (let i = 1; i < mTurns.length; i++) { const cur = metSet(mTurns[i]), prev = metSet(mTurns[i - 1]); for (const p of cur) if (!prev.has(p)) { const [a, b] = p.split(',').map(Number); add('first_contact', mTurns[i], { civs: [a, b] }); } }

  // ---------- GOLDEN AGES (golden diff) ----------
  const goldByTurn = byTurn(q(`SELECT turn, civ FROM golden WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const gTurns = sortedKeys(goldByTurn);
  const goldSet = (t) => new Set(goldByTurn.get(t).map((r) => r.civ));
  for (let i = 0; i < gTurns.length; i++) { const cur = goldSet(gTurns[i]), prev = i ? goldSet(gTurns[i - 1]) : new Set(); for (const civ of cur) if (!prev.has(civ)) add('golden_age', gTurns[i], { civs: [civ] }); }

  // ---------- WORLD WONDERS (first appearance of each unique wonder) ----------
  const seenWon = new Set();
  for (const w of q(`SELECT turn, civ, x, y, b FROM wonders WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch))
    if (!seenWon.has(w.b)) { seenWon.add(w.b); add('wonder_built', w.turn, { x: w.x, y: w.y, civs: [w.civ], data: { wonder: w.b } }); }

  // ---------- RELIGION founded + faith spread ----------
  const relByTurn = byTurn(q(`SELECT turn, civ, rel FROM religions WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const seenRel = new Set();
  for (const t of sortedKeys(relByTurn)) for (const r of relByTurn.get(t)) if (!seenRel.has(r.civ)) { seenRel.add(r.civ); add('religion_founded', t, { civs: [r.civ], data: { rel: r.rel } }); }
  const crByTurn = byTurn(q(`SELECT turn, x, y, rel FROM city_religion WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const crTurns = sortedKeys(crByTurn);
  const crMap = (t) => { const m = new Map(); for (const r of crByTurn.get(t)) m.set(r.x + ',' + r.y, r.rel); return m; };
  for (let i = 1; i < crTurns.length; i++) { const cur = crMap(crTurns[i]), prev = crMap(crTurns[i - 1]); for (const [pos, rel] of cur) if (prev.get(pos) !== rel) { const [x, y] = pos.split(',').map(Number); add('faith_spread', crTurns[i], { x, y, data: { rel } }); } }

  // ---------- POLICIES + IDEOLOGY ----------
  const polName = new Map(q(`SELECT pol_id, type FROM polnames WHERE game_id=?`).all(gameId).map((r) => [r.pol_id, r.type]));
  const polByTurn = byTurn(q(`SELECT turn, civ, ids FROM policies WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const polT = sortedKeys(polByTurn);
  const polMap = (t) => { const m = new Map(); for (const r of polByTurn.get(t)) m.set(r.civ, new Set((r.ids || '').split(',').filter(Boolean).map(Number))); return m; };
  for (let i = 1; i < polT.length; i++) { const cur = polMap(polT[i]), prev = polMap(polT[i - 1]); for (const [civ, ids] of cur) { const before = prev.get(civ) || new Set(); for (const id of ids) if (!before.has(id)) add('policy_adopted', polT[i], { civs: [civ], data: { policy: polName.get(id) || ('POL#' + id) } }); } }
  const ideoByTurn = byTurn(q(`SELECT turn, civ, tree FROM ideologies WHERE game_id=? AND branch=? ORDER BY turn`).all(gameId, branch));
  const ideoT = sortedKeys(ideoByTurn);
  const ideoMap = (t) => new Map(ideoByTurn.get(t).map((r) => [r.civ, r.tree]));
  for (let i = 0; i < ideoT.length; i++) { const cur = ideoMap(ideoT[i]), prev = i ? ideoMap(ideoT[i - 1]) : new Map(); for (const [civ, tree] of cur) if (prev.get(civ) !== tree) add('ideology_adopted', ideoT[i], { civs: [civ], data: { tree } }); }

  // ---------- write ----------
  db.prepare(`DELETE FROM events WHERE game_id=? AND branch=?`).run(gameId, branch);
  const ins = db.prepare(`INSERT INTO events
    (game_id, branch, turn, year, type, severity, x, y, civs, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  out.sort((a, b) => a.turn - b.turn);
  for (const e of out) ins.run(gameId, branch, e.turn, e.year, e.type, e.severity, e.x, e.y, e.civs, e.data);
  return out.length;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(process.env.PF_DB || DEFAULT_DB);
  const gameId = process.argv[2];
  const branch = Number(process.argv[3] || 0);
  if (!gameId) { console.error('usage: node archive/events.mjs <gameId> [branch]'); process.exit(1); }
  const n = deriveEvents(db, gameId, branch);
  const rows = db.prepare(`SELECT type, COUNT(*) c FROM events WHERE game_id=? AND branch=? GROUP BY type ORDER BY c DESC`).all(gameId, branch);
  console.log(`Derived ${n} events for ${gameId}:`);
  for (const r of rows) console.log(`  ${r.type.padEnd(16)} ${r.c}`);
}
