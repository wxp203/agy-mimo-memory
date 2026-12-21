import * as fs from "node:fs"
import * as path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { getDbPath } from "./config.ts"

let cachedDb: DatabaseSync | null = null
let cachedPath: string | null = null

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS memory_fts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  body_idx TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  last_indexed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS memory_fts_scope_idx ON memory_fts (scope, scope_id);
CREATE INDEX IF NOT EXISTS memory_fts_type_idx ON memory_fts (type);

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts_idx USING fts5(
  body_idx,
  content='memory_fts',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 1'
);

CREATE TRIGGER IF NOT EXISTS memory_fts_ai AFTER INSERT ON memory_fts BEGIN
  INSERT INTO memory_fts_idx(rowid, body_idx) VALUES(NEW.id, NEW.body_idx);
END;

CREATE TRIGGER IF NOT EXISTS memory_fts_ad AFTER DELETE ON memory_fts BEGIN
  INSERT INTO memory_fts_idx(memory_fts_idx, rowid, body_idx) VALUES('delete', OLD.id, OLD.body_idx);
END;

CREATE TRIGGER IF NOT EXISTS memory_fts_au AFTER UPDATE ON memory_fts BEGIN
  INSERT INTO memory_fts_idx(memory_fts_idx, rowid, body_idx) VALUES('delete', OLD.id, OLD.body_idx);
  INSERT INTO memory_fts_idx(rowid, body_idx) VALUES(NEW.id, NEW.body_idx);
END;

CREATE TABLE IF NOT EXISTS history_files (
  path TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  last_indexed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS history_parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  part_id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  step_index INTEGER NOT NULL,
  role TEXT NOT NULL,
  part_type TEXT NOT NULL,
  tool_name TEXT,
  time_created INTEGER NOT NULL,
  body TEXT NOT NULL,
  body_idx TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS history_parts_session_idx ON history_parts (session_id, step_index);
CREATE INDEX IF NOT EXISTS history_parts_message_idx ON history_parts (message_id);
CREATE INDEX IF NOT EXISTS history_parts_tool_idx ON history_parts (tool_name);
CREATE INDEX IF NOT EXISTS history_parts_time_idx ON history_parts (time_created);

CREATE VIRTUAL TABLE IF NOT EXISTS history_fts_idx USING fts5(
  body_idx,
  content='history_parts',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 1'
);

CREATE TRIGGER IF NOT EXISTS history_parts_ai AFTER INSERT ON history_parts BEGIN
  INSERT INTO history_fts_idx(rowid, body_idx) VALUES(NEW.id, NEW.body_idx);
END;

CREATE TRIGGER IF NOT EXISTS history_parts_ad AFTER DELETE ON history_parts BEGIN
  INSERT INTO history_fts_idx(history_fts_idx, rowid, body_idx) VALUES('delete', OLD.id, OLD.body_idx);
END;

CREATE TRIGGER IF NOT EXISTS history_parts_au AFTER UPDATE ON history_parts BEGIN
  INSERT INTO history_fts_idx(history_fts_idx, rowid, body_idx) VALUES('delete', OLD.id, OLD.body_idx);
  INSERT INTO history_fts_idx(rowid, body_idx) VALUES(NEW.id, NEW.body_idx);
END;
`

export function openDb(customPath?: string): DatabaseSync {
  const dbPath = customPath ?? getDbPath()
  if (cachedDb && cachedPath === dbPath) return cachedDb

  if (cachedDb) {
    try {
      cachedDb.close()
    } catch {
      // ignore close errors
    }
    cachedDb = null
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec("PRAGMA journal_mode = WAL;")
  db.exec("PRAGMA busy_timeout = 5000;")
  db.exec("PRAGMA synchronous = NORMAL;")
  db.exec(SCHEMA_SQL)

  cachedDb = db
  cachedPath = dbPath
  return db
}

export function closeDb(): void {
  if (cachedDb) {
    try {
      cachedDb.close()
    } catch {
      // ignore
    }
    cachedDb = null
    cachedPath = null
  }
}
