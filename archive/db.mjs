// Archive store: open/create the SQLite database and apply the schema.
// Uses Node's built-in node:sqlite (Node >= 22.5) -- no native dependency.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DB = join(__dir, '..', 'store', 'planets.sqlite');

export function openDb(path = DEFAULT_DB) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 4000;');   // harvester + cockpit both write -> wait, don't error
  db.exec(readFileSync(join(__dir, 'schema.sql'), 'utf8'));
  return db;
}
