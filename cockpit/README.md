# Cockpit

Live planet viewer. Reuses the proven Three.js globe + `compose()` blur technique
(terrain → soft territory → fog → markers) and reads the archive **live** so the
planet evolves as you play.

## Run

```bash
npm run cockpit          # serves http://localhost:7838 AND captures in-process
```

This is the only command you need — **capture runs inside the cockpit** (auto-on at
boot), so there's no separate harvester terminal. Open `http://localhost:7838` in a
browser (WSL2 forwards localhost to Windows). The page polls every 2s.

- **Capture mode** — toggle the in-process Lua.log watcher on/off (green dot = on).
- **Worlds** — every captured world with status + max turn; `▸` views one, `✕` deletes
  it (and its exported folder if completed). Deletes stick while capture runs; a cockpit
  restart can revive a world still present in the live log (v1.1: persistent read offset).

(`npm run harvest` still exists for headless/always-on capture without the UI.)

## Hands-off automation
- **Mod loads → cockpit pops up:** when the logger prints `PFLOG_BOOT` live (a game
  loads / Civ relaunches), the server opens the Windows browser to the cockpit
  (debounced 60s; disable with `PF_AUTOOPEN=0`). Requires the server already running.
- **Civ closes → save prompt:** the server polls the Windows process list; when the
  Civ process disappears, the cockpit prompts "Save this world before moving on?".

For these to fire while you're just playing, the cockpit must be running — the next
step is autostarting it with Windows so it's always on (the brief's tray milestone).

- **Follow live** — snap to the newest turn as the harvester ingests it.
- **Fog of war** — mask the map to the human team's view (0 unrevealed / 1 foggy /
  2 visible). Capture stays omniscient; this is purely a view layer. Off = full truth
  (for finished planets, which get fog removed anyway).
- **Spin** — idle globe rotation. Drag to rotate, scroll to zoom.

## API
- `GET /api/games` — list captured planets
- `GET /api/timeline?game=<id>&branch=<n>` — exported timeline (defaults to latest game)

## Status / roadmap
- v0 ✅ served web viewer: terrain, soft territory, fog toggle, live-follow, city
  landmarks, civ legend, scrub/play.
- Next: units as live markers, real road/rail network from route tiles, shipping
  lanes, city-prominence scaling, century era-plate export + chronicle (milestones 5–7).
- Later: wrap this in Electron for the native tray/autostart shell (milestone 8).
