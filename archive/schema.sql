-- PlanetForge archive schema. Source of truth (the Lua.log is ephemeral).
-- A captured game = a planet that moves through a lifecycle and is searchable.
-- Snapshot/per-turn rows are keyed with a `branch` so reloading an earlier save
-- forks a timeline instead of corrupting it (see ingest.mjs).
--
-- NOTE: Civ city/unit ids are per-player, not global -> always key on (owner,id).

CREATE TABLE IF NOT EXISTS games (
  game_id    TEXT PRIMARY KEY,
  name       TEXT,                         -- planet name, assigned at build time
  width      INTEGER,
  height     INTEGER,
  wrap_x     INTEGER,
  human      INTEGER,
  status     TEXT NOT NULL DEFAULT 'capturing',  -- capturing|built|signed-off|archived
  max_branch INTEGER NOT NULL DEFAULT 0,
  first_seen TEXT,
  last_seen  TEXT
);

CREATE TABLE IF NOT EXISTS civs (
  game_id   TEXT, player_id INTEGER,
  civ_type  INTEGER, name TEXT, human INTEGER,
  PRIMARY KEY (game_id, player_id)
);

CREATE TABLE IF NOT EXISTS minors (     -- city-states + barbarians (owner ids >= MAX_MAJOR_CIVS)
  game_id TEXT, id INTEGER, name TEXT, barb INTEGER,
  PRIMARY KEY (game_id, id)
);

CREATE TABLE IF NOT EXISTS terrain (   -- static base map, one row per map row
  game_id TEXT, y INTEGER, row TEXT,
  PRIMARY KEY (game_id, y)
);

CREATE TABLE IF NOT EXISTS turns (
  game_id TEXT, branch INTEGER, turn INTEGER, year INTEGER,
  PRIMARY KEY (game_id, branch, turn)
);

CREATE TABLE IF NOT EXISTS cities (
  game_id TEXT, branch INTEGER, turn INTEGER, owner INTEGER, city_id INTEGER,
  name TEXT, x INTEGER, y INTEGER, pop INTEGER, cap INTEGER,
  PRIMARY KEY (game_id, branch, turn, owner, city_id)
);

CREATE TABLE IF NOT EXISTS units (
  game_id TEXT, branch INTEGER, turn INTEGER, owner INTEGER, unit_id INTEGER,
  ut TEXT, x INTEGER, y INTEGER, hp INTEGER, dom INTEGER,
  PRIMARY KEY (game_id, branch, turn, owner, unit_id)
);

CREATE TABLE IF NOT EXISTS territory (  -- ownership snapshot, row-encoded
  game_id TEXT, branch INTEGER, turn INTEGER, y INTEGER, row TEXT,
  PRIMARY KEY (game_id, branch, turn, y)
);

CREATE TABLE IF NOT EXISTS fog (        -- human team's view mask, row-encoded
  game_id TEXT, branch INTEGER, turn INTEGER, y INTEGER, row TEXT,
  PRIMARY KEY (game_id, branch, turn, y)
);

CREATE TABLE IF NOT EXISTS improvements (
  game_id TEXT, branch INTEGER, turn INTEGER, x INTEGER, y INTEGER,
  imp TEXT, route INTEGER,
  PRIMARY KEY (game_id, branch, turn, x, y)
);

CREATE TABLE IF NOT EXISTS eras (        -- each civ's era per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER, era INTEGER,
  PRIMARY KEY (game_id, branch, turn, civ)
);

CREATE TABLE IF NOT EXISTS wars (        -- at-war major-civ pairs per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, a INTEGER, b INTEGER,
  PRIMARY KEY (game_id, branch, turn, a, b)
);

CREATE TABLE IF NOT EXISTS technames (   -- tech id -> type, per game (static)
  game_id TEXT, tech_id INTEGER, type TEXT,
  PRIMARY KEY (game_id, tech_id)
);

CREATE TABLE IF NOT EXISTS nwonders (    -- natural wonder locations, per game (static)
  game_id TEXT, x INTEGER, y INTEGER, feature TEXT,
  PRIMARY KEY (game_id, x, y)
);

CREATE TABLE IF NOT EXISTS wonders (     -- world wonders present per snapshot (b = unique building)
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER, x INTEGER, y INTEGER, b TEXT,
  PRIMARY KEY (game_id, branch, turn, b)
);

CREATE TABLE IF NOT EXISTS met (         -- met major-civ pairs per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, a INTEGER, b INTEGER,
  PRIMARY KEY (game_id, branch, turn, a, b)
);

CREATE TABLE IF NOT EXISTS golden (      -- civs in a golden age per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER,
  PRIMARY KEY (game_id, branch, turn, civ)
);

CREATE TABLE IF NOT EXISTS religions (   -- religion founded by each civ per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER, rel INTEGER,
  PRIMARY KEY (game_id, branch, turn, civ)
);

CREATE TABLE IF NOT EXISTS city_religion ( -- each city's majority faith per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, x INTEGER, y INTEGER, rel INTEGER,
  PRIMARY KEY (game_id, branch, turn, x, y)
);

CREATE TABLE IF NOT EXISTS polnames (    -- policy id -> type, per game (static)
  game_id TEXT, pol_id INTEGER, type TEXT,
  PRIMARY KEY (game_id, pol_id)
);

CREATE TABLE IF NOT EXISTS policies (    -- each civ's adopted policy ids per snapshot (CSV)
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER, ids TEXT,
  PRIMARY KEY (game_id, branch, turn, civ)
);

CREATE TABLE IF NOT EXISTS ideologies (  -- each civ's ideology branch per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER, tree INTEGER,
  PRIMARY KEY (game_id, branch, turn, civ)
);

CREATE TABLE IF NOT EXISTS scores (      -- per-civ victory-axis scorecard per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER,
  score INTEGER, culture INTEGER, tourism INTEGER, science INTEGER,
  faith INTEGER, gold INTEGER, might INTEGER, works INTEGER, ship INTEGER, infl INTEGER,
  PRIMARY KEY (game_id, branch, turn, civ)
);

CREATE TABLE IF NOT EXISTS csally (      -- each city-state's major ally per snapshot
  game_id TEXT, branch INTEGER, turn INTEGER, cs INTEGER, ally INTEGER,
  PRIMARY KEY (game_id, branch, turn, cs)
);

CREATE TABLE IF NOT EXISTS victories (   -- the declared victory (one per game)
  game_id TEXT PRIMARY KEY, turn INTEGER, civ INTEGER, vtype TEXT
);

CREATE TABLE IF NOT EXISTS techs (       -- each civ's known tech ids per snapshot (CSV)
  game_id TEXT, branch INTEGER, turn INTEGER, civ INTEGER, ids TEXT,
  PRIMARY KEY (game_id, branch, turn, civ)
);

-- DERIVED history. Recomputed wholesale from the raw tables by archive/events.mjs,
-- so it is safe to wipe-and-rebuild as the derivation logic improves.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT, branch INTEGER, turn INTEGER, year INTEGER,
  type TEXT,          -- battle|city_founded|city_captured|city_razed|era_advance|
                      -- war_declared|peace|tech_unlocked|ruins_found|dig_excavated
  severity TEXT,      -- skirmish|battle|major_battle|major_defeat|major_victory|NULL
  x INTEGER, y INTEGER,
  civs TEXT,          -- JSON array of involved civ ids
  data TEXT           -- JSON: casualties, names, details
);
CREATE INDEX IF NOT EXISTS idx_events_game  ON events (game_id, branch, type);

CREATE INDEX IF NOT EXISTS idx_turns_game   ON turns (game_id, branch);
CREATE INDEX IF NOT EXISTS idx_cities_turn  ON cities (game_id, branch, turn);
CREATE INDEX IF NOT EXISTS idx_units_turn   ON units (game_id, branch, turn);
