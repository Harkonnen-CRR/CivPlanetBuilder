// Ingest PFLOG records into the archive. Idempotent (INSERT OR REPLACE on the
// natural keys) so re-reading the same log -- or a save/reload that re-fires the
// mod -- never duplicates. A backward turn jump (reloaded an earlier save) forks
// a new branch instead of overwriting the existing timeline.

const b = (v) => (v ? 1 : 0);
const nOrNull = (v) => (v === undefined ? null : v);

export function createIngest(db) {
  const S = {
    upsertGame: db.prepare(`
      INSERT INTO games (game_id, width, height, wrap_x, human, first_seen, last_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(game_id) DO UPDATE SET
        width=excluded.width, height=excluded.height, wrap_x=excluded.wrap_x,
        human=excluded.human, last_seen=excluded.last_seen`),
    ensureGame: db.prepare(`
      INSERT INTO games (game_id, first_seen, last_seen) VALUES (?, ?, ?)
      ON CONFLICT(game_id) DO UPDATE SET last_seen=excluded.last_seen`),
    setMaxBranch: db.prepare(
      `UPDATE games SET max_branch=MAX(max_branch, ?) WHERE game_id=?`),
    civ: db.prepare(`INSERT OR REPLACE INTO civs
      (game_id, player_id, civ_type, name, human) VALUES (?, ?, ?, ?, ?)`),
    minor: db.prepare(`INSERT OR REPLACE INTO minors
      (game_id, id, name, barb) VALUES (?, ?, ?, ?)`),
    terrain: db.prepare(
      `INSERT OR REPLACE INTO terrain (game_id, y, row) VALUES (?, ?, ?)`),
    turn: db.prepare(`INSERT OR REPLACE INTO turns
      (game_id, branch, turn, year) VALUES (?, ?, ?, ?)`),
    city: db.prepare(`INSERT OR REPLACE INTO cities
      (game_id, branch, turn, owner, city_id, name, x, y, pop, cap)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    unit: db.prepare(`INSERT OR REPLACE INTO units
      (game_id, branch, turn, owner, unit_id, ut, x, y, hp, dom)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    terr: db.prepare(`INSERT OR REPLACE INTO territory
      (game_id, branch, turn, y, row) VALUES (?, ?, ?, ?, ?)`),
    fog: db.prepare(`INSERT OR REPLACE INTO fog
      (game_id, branch, turn, y, row) VALUES (?, ?, ?, ?, ?)`),
    imp: db.prepare(`INSERT OR REPLACE INTO improvements
      (game_id, branch, turn, x, y, imp, route) VALUES (?, ?, ?, ?, ?, ?, ?)`),
    era: db.prepare(`INSERT OR REPLACE INTO eras
      (game_id, branch, turn, civ, era) VALUES (?, ?, ?, ?, ?)`),
    war: db.prepare(`INSERT OR REPLACE INTO wars
      (game_id, branch, turn, a, b) VALUES (?, ?, ?, ?, ?)`),
    techname: db.prepare(`INSERT OR REPLACE INTO technames
      (game_id, tech_id, type) VALUES (?, ?, ?)`),
    nwonder: db.prepare(`INSERT OR REPLACE INTO nwonders
      (game_id, x, y, feature) VALUES (?, ?, ?, ?)`),
    wonder: db.prepare(`INSERT OR REPLACE INTO wonders
      (game_id, branch, turn, civ, x, y, b) VALUES (?, ?, ?, ?, ?, ?, ?)`),
    met: db.prepare(`INSERT OR REPLACE INTO met
      (game_id, branch, turn, a, b) VALUES (?, ?, ?, ?, ?)`),
    golden: db.prepare(`INSERT OR REPLACE INTO golden
      (game_id, branch, turn, civ) VALUES (?, ?, ?, ?)`),
    relig: db.prepare(`INSERT OR REPLACE INTO religions
      (game_id, branch, turn, civ, rel) VALUES (?, ?, ?, ?, ?)`),
    crel: db.prepare(`INSERT OR REPLACE INTO city_religion
      (game_id, branch, turn, x, y, rel) VALUES (?, ?, ?, ?, ?, ?)`),
    polname: db.prepare(`INSERT OR REPLACE INTO polnames
      (game_id, pol_id, type) VALUES (?, ?, ?)`),
    pol: db.prepare(`INSERT OR REPLACE INTO policies
      (game_id, branch, turn, civ, ids) VALUES (?, ?, ?, ?, ?)`),
    ideo: db.prepare(`INSERT OR REPLACE INTO ideologies
      (game_id, branch, turn, civ, tree) VALUES (?, ?, ?, ?, ?)`),
    score: db.prepare(`INSERT OR REPLACE INTO scores
      (game_id, branch, turn, civ, score, culture, tourism, science, faith, gold, might, works, ship, infl)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    csally: db.prepare(`INSERT OR REPLACE INTO csally
      (game_id, branch, turn, cs, ally) VALUES (?, ?, ?, ?, ?)`),
    victory: db.prepare(`INSERT OR REPLACE INTO victories
      (game_id, turn, civ, vtype) VALUES (?, ?, ?, ?)`),
    tech: db.prepare(`INSERT OR REPLACE INTO techs
      (game_id, branch, turn, civ, ids) VALUES (?, ?, ?, ?, ?)`),
  };

  // Per-game cursor: branch + last turn seen, seeded fresh from the log STREAM
  // (never from the DB) so a full re-read replays identical branch decisions and
  // INSERT OR REPLACE stays idempotent. Branch numbering is per-session; the
  // watcher resets it on log truncation (Civ relaunch) via resetCursors().
  // KNOWN v1.1 gap: a reload-to-earlier-turn that straddles a relaunch boundary
  // is not detected (we've lost the in-memory lastTurn).
  const cursor = new Map();
  const now = () => new Date().toISOString();

  function loadCursor(g) {
    let st = cursor.get(g);
    if (!st) { st = { branch: 0, lastTurn: -1 }; cursor.set(g, st); }
    return st;
  }
  const branchOf = (g) => loadCursor(g).branch;

  function handle(rec) {
    const g = rec.g;
    if (!g) return;
    switch (rec.k) {
      case 'game':
        S.upsertGame.run(g, nOrNull(rec.w), nOrNull(rec.h), b(rec.wrapX),
          nOrNull(rec.human), now(), now());
        break;
      case 'civ':
        S.ensureGame.run(g, now(), now());
        S.civ.run(g, rec.id, nOrNull(rec.civType), nOrNull(rec.name), b(rec.human));
        break;
      case 'minor':
        S.ensureGame.run(g, now(), now());
        S.minor.run(g, rec.id, nOrNull(rec.name), b(rec.barb));
        break;
      case 'terrain':
        S.ensureGame.run(g, now(), now());
        S.terrain.run(g, rec.y, rec.row);
        break;
      case 'turn': {
        S.ensureGame.run(g, now(), now());
        const st = loadCursor(g);
        if (rec.t < st.lastTurn) {            // reloaded an earlier save -> fork
          st.branch += 1;
          S.setMaxBranch.run(st.branch, g);
        }
        st.lastTurn = rec.t;
        S.turn.run(g, st.branch, rec.t, nOrNull(rec.year));
        break;
      }
      case 'city':
        S.city.run(g, branchOf(g), rec.t, rec.owner, rec.id, nOrNull(rec.name),
          rec.x, rec.y, nOrNull(rec.pop), b(rec.cap));
        break;
      case 'unit':
        S.unit.run(g, branchOf(g), rec.t, rec.owner, rec.id, nOrNull(rec.ut),
          rec.x, rec.y, nOrNull(rec.hp), nOrNull(rec.dom));
        break;
      case 'terr':
        S.terr.run(g, branchOf(g), rec.t, rec.y, rec.row);
        break;
      case 'fog':
        S.fog.run(g, branchOf(g), rec.t, rec.y, rec.row);
        break;
      case 'imp':
        S.imp.run(g, branchOf(g), rec.t, rec.x, rec.y, nOrNull(rec.imp), nOrNull(rec.route));
        break;
      case 'cera':
        S.era.run(g, branchOf(g), rec.t, rec.civ, nOrNull(rec.era));
        break;
      case 'war':
        S.war.run(g, branchOf(g), rec.t, rec.a, rec.b);
        break;
      case 'techname':
        S.techname.run(g, rec.id, nOrNull(rec.type));
        break;
      case 'nwonder':
        S.nwonder.run(g, rec.x, rec.y, nOrNull(rec.feature));
        break;
      case 'wonder':
        S.wonder.run(g, branchOf(g), rec.t, rec.civ, rec.x, rec.y, nOrNull(rec.b));
        break;
      case 'met':
        S.met.run(g, branchOf(g), rec.t, rec.a, rec.b);
        break;
      case 'golden':
        S.golden.run(g, branchOf(g), rec.t, rec.civ);
        break;
      case 'relig':
        S.relig.run(g, branchOf(g), rec.t, rec.civ, rec.rel);
        break;
      case 'crel':
        S.crel.run(g, branchOf(g), rec.t, rec.x, rec.y, rec.rel);
        break;
      case 'polname':
        S.polname.run(g, rec.id, nOrNull(rec.type));
        break;
      case 'pol':
        S.pol.run(g, branchOf(g), rec.t, rec.civ, nOrNull(rec.ids));
        break;
      case 'ideo':
        S.ideo.run(g, branchOf(g), rec.t, rec.civ, rec.tree);
        break;
      case 'score':
        S.score.run(g, branchOf(g), rec.t, rec.civ, nOrNull(rec.score), nOrNull(rec.culture),
          nOrNull(rec.tourism), nOrNull(rec.science), nOrNull(rec.faith), nOrNull(rec.gold),
          nOrNull(rec.might), nOrNull(rec.works), nOrNull(rec.ship), nOrNull(rec.infl));
        break;
      case 'csally':
        S.csally.run(g, branchOf(g), rec.t, rec.cs, rec.ally);
        break;
      case 'victory':
        S.victory.run(g, rec.t, rec.civ, nOrNull(rec.vtype));
        break;
      case 'tech':
        S.tech.run(g, branchOf(g), rec.t, rec.civ, nOrNull(rec.ids));
        break;
      default:
        break; // unknown kinds ignored (forward-compatible)
    }
  }

  // called by the watcher when the log is truncated (Civ relaunch = new session)
  function resetCursors() { cursor.clear(); }

  return { handle, resetCursors };
}
