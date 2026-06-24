# PlanetForge — Operations & Troubleshooting

A practical reference for running, controlling, and debugging PlanetForge. Written so
it can be folded into the eventual unified app framework (see the last section).

---

## 1. What it does (data flow)

```
  Civ V (LekMod) ──prints──▶  Lua.log  ──tailed by──▶  capture loop
   + PlanetForge                                            │ parses "PFLOG {...}"
   Logger mod (read-only)                                   ▼
                                                      SQLite archive  (store/planets.sqlite)
                                                            │  source of truth
                                          exporter ◀────────┤
                                              │             │
                                        timeline.json       │
                                              ▼             ▼
                                          Cockpit (browser globe)  ◀── you watch / build / export
```

- **Logger mod** (Lua/XML, in Civ): read-only; emits one tagged `PFLOG {...}` JSON line
  per record to `Lua.log`. Never changes gameplay.
- **Capture loop** (`harvester/capture.mjs`): tails `Lua.log`, ingests into SQLite.
  Runs **in-process inside the cockpit** (toggle), or standalone (`npm run harvest`).
- **Archive** (`archive/`, `node:sqlite`): the durable store. The `Lua.log` is ephemeral.
- **Cockpit** (`cockpit/`): web server + globe viewer at **http://localhost:7838**.

---

## 2. Key paths, ports, commands

| Thing | Where |
|---|---|
| Civ log (tailed) | `/mnt/c/Users/mpste/OneDrive/Documents/My Games/Sid Meier's Civilization 5/Logs/Lua.log` |
| Logger mod (installed) | `…/My Games/…Civilization 5/MODS/PlanetForge Logger (v 1)/` |
| Archive DB | `store/planets.sqlite` (repo) |
| Completed worlds | `planets/<slug>/` (repo) |
| Autostart module | `~/.hark/` (shared, cross-project) |
| Windows startup hook | `…/AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/hark-autostart.bat` |
| Cockpit port | **7838** |

```bash
npm run cockpit              # serve UI + capture in-process (the main command)
npm run harvest              # headless capture only (no UI)
npm run report               # text summary of the archive
node archive/purge.mjs <id>  # delete one world from the archive (by gameId)
~/.hark/hark status          # autostart: master switch + program states
```

Env overrides: `PF_PORT`, `PF_LOG`, `PF_DB`, `PF_AUTOOPEN=0` (disable browser pop-up).

---

## 3. A normal session

1. Boot the PC → autostart launches the cockpit (or run `npm run cockpit`).
2. Launch Civ → **Mods → Single Player → start a game** (must go through the Mods menu —
   see Troubleshooting). The mod prints `PFLOG_BOOT`; the cockpit browser pops up.
3. Reroll freely — each game is captured as `capturing`; the cockpit follows the newest.
4. The cockpit **auto-follows the live game**. If it switches to a different game (a new
   reroll/reload) and the previous one had real progress, it asks once to confirm you're
   on the right game. Delete throwaways from the **Worlds** list (`✕`).
5. **Close Civ** → the cockpit prompts to **save** the world (exports `planets/<slug>/`).

**World lifecycle:** `capturing → completed`.

**Cockpit controls:** Capture toggle (●/○) · Worlds list (`▸` view, `✕` delete) ·
Follow-live · Fog-of-war (your view vs. full truth) · Spin · Save completed world.

---

## 4. Automation

- **Mod load → cockpit pops up:** capture sees a live `PFLOG_BOOT` → server opens the
  Windows browser (debounced 60s; `PF_AUTOOPEN=0` to disable). Needs the cockpit running.
- **Civ close → save prompt:** server polls the Windows process list (`tasklist.exe`);
  on the Civ-process disappearing it prompts you to save.
- **Autostart:** `~/.hark` launches the cockpit at login. See `~/.hark/README.md`.

---

## 5. Troubleshooting

**Cockpit shows nothing / "still the old world" / won't load**
- Is the server running? `~/.hark/hark status` or `curl -s -o /dev/null -w '%{http_code}' http://localhost:7838/`.
  If not: `~/.hark/hark start planetforge-cockpit` (or `npm run cockpit`).
- Is capture on? Capture toggle should be ●/green. Check `curl http://localhost:7838/api/capture`.

**No new data / the logger isn't firing (no `PFLOG` in the log)** — the #1 issue.
- The mod only **activates** when you start the game **through the Mods menu's Single
  Player flow**. "Play Now", an in-game restart, or loading a save outside that flow
  leaves the logger dormant (Enabled ≠ Activated).
- Fix: exit to **Mods**, confirm *PlanetForge Logger* is ticked, **Single Player → start
  (or Load Game)**. Verify: look for `PFLOG_BOOT` near the end of `Lua.log`.
- Also confirm Civ logging is on: `config.ini` → `LoggingEnabled = 1`.

**Globe is almost entirely black**
- That's **Fog of war** at an early turn (you've barely explored). Toggle **Fog of war OFF**
  to see the whole planet; ON shows your real explored view.

**A world I purged/deleted came back**
- Civ overwrites `Lua.log` only at **relaunch**, not between games. Multiple rerolls pile
  into one log; restarting capture re-reads it and revives still-present games. Deletes
  stick while capture runs continuously; a **Civ relaunch** resets the log and they stay gone.
  (v1.1 fix: persist the read offset / purge tombstones.)

**Cockpit is showing the wrong game**
- It auto-follows the most recently captured game. To force one, click `▸` on it in the
  **Worlds** list (pins it); click **follow live ↺** to return to auto-follow.

**Port 7838 already in use / two cockpits**
- An old instance is lingering. `~/.hark/hark restart planetforge-cockpit`. If started
  manually, find it: `pgrep -af node | grep cockpit/server`.

**`grep` finds nothing in `Lua.log` even though there's data**
- The log can contain a non-ASCII byte (accented civ/unit name) that makes `grep` treat it
  as binary. Decode as latin-1 (the capture loop already handles this):
  `python3 -c "import sys;print(open(sys.argv[1],'rb').read().decode('latin-1').count('PFLOG '))" "<log>"`.

**Autostart didn't launch at login**
- Check `~/.hark/logs/boot.log` and `~/.hark/hark status`.
- WSL may not keep a detached process alive after the login `wsl.exe` call returns. If so,
  switch the hook from the Startup `.bat` to a **Task Scheduler** task that keeps WSL up
  (more robust for long-running background processes).

**I think a program is misbehaving — cut it off**
- `~/.hark/hark disable planetforge-cockpit` (one program) or `~/.hark/hark off` (everything).
  The registry only starts/stops processes; it never deletes data.

---

## 6. Folding into the unified app framework

The integration surface is **`~/.hark`** (see its README). Principles:

- **One OS hook, many programs.** Don't give each app its own Startup entry — register it
  into `~/.hark` and let the single hook launch it. The framework can own/replace that hook.
- **`registry.json` is the contract.** `{ enabled, programs: { <name>: { enabled, cmd, cwd,
  desc } } }`. A framework UI can read/write it directly or shell out to `hark`.
- **Master + per-program switches are the safety model.** Surface them in the framework so a
  bad program can be cut off in one place without data risk.
- **PlanetForge is one registered program** (`planetforge-cockpit`). Its `/api/*` endpoints
  (capture toggle, games list, designate/clear/complete/delete) are a usable control surface
  the framework could drive or embed.
