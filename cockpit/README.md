# Cockpit (planned — milestone 4)

Electron app (Windows) that reuses the proven Three.js renderer (`planet_history_console.html` from the
build brief) as its core. Reads the archive store, drives the globe live, and holds Record / Build
planet / Snapshot / Export.

Carried over from the renderer largely intact: `compose(turnIndex)` (terrain + blurred territory +
roads + markers), the century sampler/filmstrip, the 3× supersampled PNG + era-plate exports, and the
tolerant `loadJSON` importer / `timeline.json` schema.

**Caveat to verify, not inherit:** in the Claude.ai iframe the globe stuck to one side / drag was
flaky. The fixes (canvas `position:absolute; inset:0`, `ResizeObserver` on the stage, pointer-capture
drag) are applied in the source; confirm the globe centers and drags in a real Electron window.

The renderer source will be dropped in here at milestone 4, after the capture pipeline
(mod → Lua.log → harvester → store) is proven.
