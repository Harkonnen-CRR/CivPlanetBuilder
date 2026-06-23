# Archive (planned — milestones 3–7)

Durable planet store + core API. **Source of truth.** SQLite, embeddable so the larger app can open
the same DB.

## Entity: Planet

A captured game becomes a Planet with:
- **metadata** — name, era span, dominant civ, turn range, created/updated
- **status** — `capturing → built (draft) → signed-off → archived`
- **raw capture** — the ingested `PFLOG` records (turns, cities, units, plots, events) keyed by
  `(gameId, turn[, branch])`
- **artifacts** — `snapshots/` (century era plates + hero shots), `chronicle.md`, `timeline.json`,
  `terrain.png`

## Core API surface (to design)

`report` · `store` · `share` · `search` over planets and their screenshots / historical events /
snapshots. The Electron cockpit is one consumer; the larger app is another. Keep UI out of this layer.

## Output folder (on Build planet)

```
planets/<world-name>/
  snapshots/      century era plates (high-res PNG) + hero shots
  chronicle.md    era-by-era prose from discrete events
  timeline.json   model the renderer/cockpit loads
  terrain.png     base map
```
