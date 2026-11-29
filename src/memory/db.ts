import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  searches TEXT NOT NULL DEFAULT '[]',
  sources TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS turns_user_ts ON turns (user_id, ts);
CREATE INDEX IF NOT EXISTS turns_user_convo ON turns (user_id, conversation_id, ts);
CREATE VIRTUAL TABLE IF NOT EXISTS turns_fts USING fts5(
  turn_id UNINDEXED,
  user_id UNINDEXED,
  body,
  tokenize = 'porter unicode61'
);
CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  turn_id TEXT NOT NULL REFERENCES turns (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  source_url TEXT,
  confidence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unverified',
  as_of INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS claims_turn ON claims (turn_id);
CREATE INDEX IF NOT EXISTS claims_user ON claims (user_id, as_of);
CREATE TABLE IF NOT EXISTS claim_checks (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claims (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  now_text TEXT NOT NULL,
  evidence_url TEXT
);
CREATE INDEX IF NOT EXISTS checks_claim ON claim_checks (claim_id, ts);
CREATE TABLE IF NOT EXISTS traces (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  model TEXT NOT NULL,
  question TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS traces_user_ts ON traces (user_id, ts);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  pages INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS documents_convo ON documents (user_id, conversation_id, ts);
`;

export function openDb(file: string): DatabaseSync {
  if (file !== ":memory:") mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}
