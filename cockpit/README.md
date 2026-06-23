# Cockpit

Live planet viewer. Reuses the proven Three.js globe + `compose()` blur technique
(terrain → soft territory → fog → markers) and reads the archive **live** so the
planet evolves as you play.

## Run

```bash
npm run cockpit          # serves http://localhost:7838
```

Open `http://localhost:7838` in a browser (WSL2 forwards localhost to Windows).
The page polls `/api/timeline` every 2s.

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
