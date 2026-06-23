// Reusable capture loop: tail the Civ Lua.log and ingest PFLOG records into the
// archive. Used both by the standalone harvester (harvester/run.mjs) and in-process
// by the cockpit server (so "capture mode" is a button, not a separate terminal).
import { createIngest } from '../archive/ingest.mjs';
import { createTail } from './tail.mjs';

export const DEFAULT_LOG = process.env.PF_LOG ||
  "/mnt/c/Users/mpste/OneDrive/Documents/My Games/Sid Meier's Civilization 5/Logs/Lua.log";

// opts.onBoot() fires when the mod prints PFLOG_BOOT during LIVE tailing (a game
// loaded / Civ relaunched) -- not during the initial catch-up read of the log.
export function createCapture(db, logPath = DEFAULT_LOG, opts = {}) {
  const ingest = createIngest(db);
  let records = 0, errors = 0, timer = null, primed = false;

  function onLine(line) {
    if (primed && opts.onBoot && line.indexOf('PFLOG_BOOT') >= 0) {
      try { opts.onBoot(); } catch { /* never let a hook break capture */ }
    }
    const i = line.indexOf('PFLOG {');
    if (i < 0) return;                       // skip BOOT/ERR/non-PFLOG lines
    let rec;
    try { rec = JSON.parse(line.slice(i + 6)); } catch { errors++; return; }
    try { ingest.handle(rec); records++; } catch { errors++; }
  }

  const tail = createTail(logPath, onLine, () => ingest.resetCursors());

  return {
    pollOnce() { tail.poll(); },
    start(intervalMs = 1000) {
      if (timer) return;
      tail.poll();           // initial catch-up: primed=false, no onBoot
      primed = true;
      timer = setInterval(() => tail.poll(), intervalMs);
    },
    stop() { if (timer) { clearInterval(timer); timer = null; } },
    status() { return { on: !!timer, records, errors, log: logPath }; },
  };
}
