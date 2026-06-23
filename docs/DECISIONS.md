# Decisions

Living record of the calls made for PlanetForge. Confirmed with the user where marked.

## Runtime & layout (confirmed 2026-06-22)

- **Runtime target: Electron on Windows.** Civ, `Lua.log`, and LekMod are Windows-native; an Electron
  Windows app gives native tray + autostart + real file-change events for the always-on multi-day
  capture the project depends on, and reuses the existing Three.js renderer almost verbatim. Develop
  and edit from WSL; package/run on Windows.
- **Repo location: WSL** at `~/github.com/civplanetbuilder` (user's choice). Source + git here; the
  Windows-run pieces (harvester, cockpit) read the Civ paths under `/mnt/c`.
- **Store: SQLite** (single embeddable file, queryable for the search requirement; the larger app can
  open the same DB). The `Lua.log` is ephemeral and never the source of truth.

## The archive (confirmed direction 2026-06-22)

The store is not a per-campaign throwaway. It is a **searchable archive of planets** with a review
lifecycle, and it is a **component of a larger app** the user is building (which will, e.g., auto-create
a "upload to World Anvil" to-do once a planet is signed off). Implications:

- **Planet is the first-class entity.** Each captured game → a planet with metadata (name, era span,
  dominant civ, turn range), raw capture, and generated artifacts (snapshots, chronicle,
  `timeline.json`, `terrain.png`).
- **Lifecycle / status:** `capturing → built (draft) → signed-off → archived`. Nothing is "done" until
  the user reviews and signs off; only then does it become eligible for downstream actions.
- **Archive must: report, store, share, search.** Design the archive as a standalone core with a clean
  API; the Electron cockpit is one front-end, not the owner of the data. Keep it embeddable so the
  larger app can call the same core.

## Open / deferred

- Snapshot cadence N: logger default `SNAPSHOT_EVERY = 3` (territory/improvement scans). Maybe adaptive by era.
- **Harvester branching is per log-session** (cursor seeded from the stream, reset on truncation) so re-reads
  stay idempotent. v1.1 gap: a reload-to-earlier-turn that straddles a Civ relaunch isn't detected as a fork.
- City/unit ids are per-player → archive keys on `(owner, id)` (verified: all capitals logged `id:8192`).
- Battle attribution: unit death-diff vs diff + a kill/combat runtime hook — probe the Lua API first.
- Shipping-lane rendering: live-per-era vs accumulated — build both, default accumulated.
- Improvement weights for city prominence: extract the real `IMPROVEMENT_*` set from the v33.10 XML;
  ship as an editable config, not hardcoded.

## Mod-loading facts (verified against this install)

- Working in-game mods here (`Reseed!`) use `EntryPoint type="InGameUIAddin"` whose XML loads Lua via
  `<LuaContext FileName="..."/>`. The logger mirrors this exactly.
- `.modinfo` `Files` carry uppercase MD5s — `mod/build-mod.sh` computes them.
- `AffectsSavedGames=0` keeps the logger read-only and safe to enable mid-campaign / alongside LekMod.
