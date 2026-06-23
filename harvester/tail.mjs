// Tail a file by polling. Handles Civ overwriting Lua.log at each launch:
// when the file shrinks below our read offset, we treat it as a new session and
// restart from the top. Polling (not inotify) because the log lives on /mnt/c.
import { openSync, fstatSync, readSync, closeSync, existsSync } from 'node:fs';

export function createTail(path, onLine, onTruncate) {
  let offset = 0;
  let leftover = '';

  function poll() {
    if (!existsSync(path)) return;
    const fd = openSync(path, 'r');
    try {
      const size = fstatSync(fd).size;
      if (size < offset) {                                // truncated -> relaunch
        offset = 0; leftover = '';
        if (onTruncate) onTruncate();
      }
      if (size <= offset) return;
      const len = size - offset;
      const buf = Buffer.allocUnsafe(len);
      const read = readSync(fd, buf, 0, len, offset);
      offset += read;
      leftover += buf.toString('utf8', 0, read);
      let idx;
      while ((idx = leftover.indexOf('\n')) >= 0) {
        const line = leftover.slice(0, idx).replace(/\r$/, '');
        leftover = leftover.slice(idx + 1);
        if (line) onLine(line);
      }
    } finally {
      closeSync(fd);
    }
  }

  return { poll, reset() { offset = 0; leftover = ''; } };
}
