# PlanetForge

Turns Civilization V (LekMod **v33.10**) campaigns into evolving fictional planets: capture a game's
full history, build a world model, render an interactive globe + century-spaced snapshots, and write a
prose chronicle — feeding a sci-fi World Anvil setting.

This repo is a component of a larger app. The captured/built planets are managed as a **searchable
archive** with a review lifecycle, not one-off exports (see `docs/DECISIONS.md`).

**📖 Running it / something broke?** See **[`docs/OPERATIONS.md`](docs/OPERATIONS.md)** — full
operations + troubleshooting guide. Autostart module: **`~/.hark/README.md`**.

## Components

| Dir          | What it is                                                                 | Status |
|--------------|----------------------------------------------------------------------------|--------|
| `mod/`       | Civ V logger mod (Lua/XML). Read-only; emits `PFLOG {...}` lines to Lua.log | v1 ✅ game/civ/terrain/turn/city/unit/territory/improvement capture |
| `harvester/` | Tails `Lua.log` → archive store; dedupe, branch-on-reload, relaunch recovery | v0 ✅ proven (incl. tests) |
| `archive/`   | Durable planet store + core API (`node:sqlite`). Source of truth. Report/store/share/search | v0 ✅ schema + ingest + report |
| `cockpit/`   | Electron app (reuses the proven Three.js renderer): watch/build/export      | planned (milestone 4) |

## Autostart — "Hark's Programs"

The cockpit is launched at Windows login via a shared, toggleable autostart registry
(`~/.hark/`, not part of this repo — it's cross-project). One OS hook (a `.bat` in the
Windows Startup folder) runs `hark start`, which launches every *enabled* program.

```bash
~/.hark/hark status                       # master switch + per-program state
~/.hark/hark disable planetforge-cockpit  # cut off just this program
~/.hark/hark off                          # KILL SWITCH for all autostart programs
bash scripts/autostart-register.sh        # (re)register this project into the registry
```

It only starts/stops processes — never touches program data — so it can't itself cause
data loss; the master/per-program switches are the "cut it off here" safety valve.

## The machine (verified 2026-06-22, this install)

- **Civ user data (OneDrive-redirected):**
  `/mnt/c/Users/mpste/OneDrive/Documents/My Games/Sid Meier's Civilization 5/`
  → `Logs/Lua.log`, `MODS/`, `Saves/`, `Replays/`
- **Civ V game install:**
  `/mnt/c/Program Files (x86)/Steam/steamapps/common/Sid Meier's Civilization V/`
- **LekMod v33.10:** installed at `.../Assets/DLC/LEKMOD_v33.10/` ✅
- **Logging:** enabling via `config.ini` `LoggingEnabled = 1` (was `0`).

## Quick start (milestone 2 — prove the log line)

```bash
# 1. install the logger mod into the Civ MODS folder
bash mod/build-mod.sh

# 2. (one-time) Civ logging is enabled in config.ini -> LoggingEnabled = 1

# 3. launch Civ V -> MODS -> enable "PlanetForge Logger" -> start/continue a game
#    (LekMod stays active; it's a DLC override and isn't disabled by this mod)

# 4. play one turn, then check the log for PFLOG lines:
grep PFLOG "/mnt/c/Users/mpste/OneDrive/Documents/My Games/Sid Meier's Civilization 5/Logs/Lua.log"
```

Expected: a `PFLOG_BOOT ...` line, a `PFLOG {"k":"game",...}` header, `{"k":"civ",...}` per civ, and
`{"k":"turn",...}` + `{"k":"city",...}` lines each turn.

## Build order (de-risks early)

1. ✅ Isolation check + scaffold
2. ▶ **Logger mod v0** — confirm a tagged line reaches `Lua.log` in a live v33.10 game *(here)*
3. Harvester v0 — tail log → store, dedupe, survive quit/relaunch
4. Cockpit v0 — Electron window + globe on real data; century plates
5. World model — prominence, rail, shipping lanes
6. Battles — unit death-diffing (+ kill hook if exposed)
7. Output — planet folder, chronicle, exports
8. Always-on polish — tray, autostart, branch-on-reload
