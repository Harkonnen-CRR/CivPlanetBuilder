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

CREATE INDEX IF NOT EXISTS idx_turns_game   ON turns (game_id, branch);
CREATE INDEX IF NOT EXISTS idx_cities_turn  ON cities (game_id, branch, turn);
CREATE INDEX IF NOT EXISTS idx_units_turn   ON units (game_id, branch, turn);
