# Harvester (planned — milestone 3)

Always-on tray companion. Watches the Civ `Lua.log` while Civ runs and appends new `PFLOG` records
into the durable archive store as they appear.

- Log path (this install):
  `/mnt/c/Users/mpste/OneDrive/Documents/My Games/Sid Meier's Civilization 5/Logs/Lua.log`
- `Lua.log` is overwritten at each Civ launch, so the harvester must persist lines into the store
  (the source of truth) continuously.
- Dedupe by `(gameId, turn)`; a backward turn jump (reloaded save) forks a branch.
- Poll the Windows-side file (native inotify is unreliable across `/mnt/c`).
- Backstop: copy `Saves/` autosaves aside so a missed stretch can be recovered.

**One rule for the UI:** a session played with the harvester off loses that stretch — territory can be
recovered from a later snapshot, but per-turn battle deaths cannot. This is why it must be always-on.
