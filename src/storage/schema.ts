import type { Database } from "bun:sqlite"

import { readRow, readRows } from "./statement.js"
import { POTION_CODE_EMBEDDING_DIMENSIONS } from "./vector.js"

export const RESOURCE_SCHEMA_VERSION = 3

const RESOURCE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS spaces (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('self', 'edge')),
  self_session_id TEXT,
  parent_session_id TEXT,
  child_session_id TEXT,
  CHECK (
    (
      kind = 'self'
      AND self_session_id IS NOT NULL
      AND parent_session_id IS NULL
      AND child_session_id IS NULL
    )
    OR
    (
      kind = 'edge'
      AND self_session_id IS NULL
      AND parent_session_id IS NOT NULL
      AND child_session_id IS NOT NULL
      AND parent_session_id <> child_session_id
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS spaces_self_identity
ON spaces(self_session_id)
WHERE kind = 'self';

CREATE UNIQUE INDEX IF NOT EXISTS spaces_edge_identity
ON spaces(parent_session_id, child_session_id)
WHERE kind = 'edge';

CREATE TABLE IF NOT EXISTS resource_id_allocations (
  resource_id TEXT PRIMARY KEY,
  prefix TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  tag_1 TEXT,
  tag_2 TEXT,
  tag_3 TEXT,
  UNIQUE (prefix, ordinal),
  CHECK (
    (tag_1 IS NULL AND tag_2 IS NULL AND tag_3 IS NULL)
    OR
    (
      tag_1 IS NOT NULL
      AND tag_2 IS NOT NULL
      AND tag_3 IS NOT NULL
      AND lower(tag_1) <> lower(tag_2)
      AND lower(tag_1) <> lower(tag_3)
      AND lower(tag_2) <> lower(tag_3)
    )
  )
);

CREATE TABLE IF NOT EXISTS resources (
  id TEXT PRIMARY KEY REFERENCES resource_id_allocations(resource_id),
  space_id INTEGER NOT NULL REFERENCES spaces(id),
  root_session_id TEXT NOT NULL CHECK (length(trim(root_session_id)) > 0),
  created_at TEXT NOT NULL,
  current_version INTEGER NOT NULL CHECK (current_version >= 1)
);

CREATE INDEX IF NOT EXISTS resources_space
ON resources(space_id, id);

CREATE INDEX IF NOT EXISTS resources_root_session
ON resources(root_session_id, id);

CREATE TABLE IF NOT EXISTS resource_versions (
  resource_id TEXT NOT NULL REFERENCES resources(id),
  version INTEGER NOT NULL CHECK (version >= 1),
  raw_body BLOB NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('text/markdown', 'application/json')),
  version_created_at TEXT NOT NULL,
  tokens INTEGER NOT NULL CHECK (tokens >= 0),
  lines INTEGER NOT NULL CHECK (lines >= 0),
  PRIMARY KEY (resource_id, version)
);

CREATE TABLE IF NOT EXISTS sections (
  resource_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  section_index INTEGER NOT NULL CHECK (section_index >= 0),
  path_json TEXT NOT NULL,
  start_byte INTEGER NOT NULL CHECK (start_byte >= 0),
  end_byte INTEGER NOT NULL CHECK (end_byte >= start_byte),
  lines INTEGER NOT NULL CHECK (lines >= 0),
  tokens INTEGER NOT NULL CHECK (tokens >= 0),
  PRIMARY KEY (resource_id, version, section_index),
  FOREIGN KEY (resource_id, version)
    REFERENCES resource_versions(resource_id, version)
);

CREATE TABLE IF NOT EXISTS index_units (
  id INTEGER PRIMARY KEY,
  unit_key TEXT NOT NULL UNIQUE,
  space_id INTEGER NOT NULL REFERENCES spaces(id),
  resource_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  unit_kind TEXT NOT NULL CHECK (unit_kind IN ('resource', 'section', 'fragment', 'json')),
  section_index INTEGER CHECK (section_index IS NULL OR section_index >= 0),
  unit_index INTEGER NOT NULL CHECK (unit_index >= 0),
  content_hash TEXT NOT NULL,
  embedding_profile TEXT,
  tokens INTEGER NOT NULL CHECK (tokens >= 0),
  FOREIGN KEY (resource_id, version)
    REFERENCES resource_versions(resource_id, version)
);

CREATE INDEX IF NOT EXISTS index_units_resource
ON index_units(resource_id, version, unit_kind, unit_index);

CREATE INDEX IF NOT EXISTS index_units_space
ON index_units(space_id, unit_kind, id);

CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  index_unit_id UNINDEXED,
  space_id UNINDEXED,
  text,
  tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS embedding_cache (
  identity TEXT NOT NULL,
  profile TEXT NOT NULL,
  dimensions INTEGER NOT NULL CHECK (dimensions > 0),
  embedding BLOB NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (identity, profile)
);

CREATE VIRTUAL TABLE IF NOT EXISTS search_vec USING vec0(
  index_unit_id INTEGER PRIMARY KEY,
  space_id INTEGER,
  unit_kind TEXT,
  embedding FLOAT[${POTION_CODE_EMBEDDING_DIMENSIONS}]
);
`

/** Initialize the current schema after sqlite-vec has been loaded. */
export function initializeResourceSchema(database: Database): void {
  database.transaction(() => {
    const row = readRow(database, "PRAGMA user_version") as
      | { readonly user_version?: unknown }
      | null
    const currentVersion = Number(row?.user_version ?? 0)

    if (!Number.isInteger(currentVersion) || currentVersion < 0) {
      throw new Error(`Invalid Resource schema version: ${String(row?.user_version)}`)
    }
    if (currentVersion > RESOURCE_SCHEMA_VERSION) {
      throw new Error(
        `Resource database schema ${currentVersion} is newer than supported schema ${RESOURCE_SCHEMA_VERSION}`,
      )
    }

    database.exec(RESOURCE_SCHEMA_SQL)
    const columns = readRows(database, "PRAGMA table_info(index_units)") as readonly { readonly name: string }[]
    if (!columns.some((column) => column.name === "embedding_profile")) {
      database.exec("ALTER TABLE index_units ADD COLUMN embedding_profile TEXT")
    }
    database.exec(`PRAGMA user_version = ${RESOURCE_SCHEMA_VERSION}`)
  }).immediate()
}
