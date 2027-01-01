-- The database of Tetra Adventure (Cloudflare D1). Times are milliseconds since 1970, UTC.

-- every line of every play log, in packets as they come in (tools/cloudlog.js reads them)
CREATE TABLE IF NOT EXISTS log(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, device TEXT NOT NULL, seat INTEGER NOT NULL, player TEXT NOT NULL, version TEXT NOT NULL,
  first INTEGER NOT NULL, lines INTEGER NOT NULL, pack TEXT NOT NULL
) STRICT;

-- one row for every fight, minigame and purchase, for questions like: where do people lose most?
CREATE TABLE IF NOT EXISTS events(
  at INTEGER NOT NULL, device TEXT NOT NULL, seat INTEGER NOT NULL, player TEXT NOT NULL, version TEXT NOT NULL,
  kind TEXT NOT NULL, what TEXT NOT NULL, name TEXT NOT NULL, result TEXT NOT NULL, ended TEXT NOT NULL,
  try INTEGER, seconds INTEGER, mine INTEGER, his INTEGER,
  PRIMARY KEY(device, seat, at, kind, what)
) STRICT, WITHOUT ROWID;

-- the saved games, one row per browser. key: the fingerprint of the secret in its cookie
CREATE TABLE IF NOT EXISTS saves(
  key TEXT PRIMARY KEY, born INTEGER NOT NULL, at INTEGER NOT NULL, device TEXT NOT NULL, who TEXT NOT NULL, version TEXT NOT NULL, pack TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- how they were at the end of the last days, in case something goes wrong
CREATE TABLE IF NOT EXISTS saves_before(
  key TEXT NOT NULL, day INTEGER NOT NULL, version TEXT NOT NULL, pack TEXT NOT NULL, PRIMARY KEY(key, day)
) STRICT, WITHOUT ROWID;

-- saved games on their way to another browser, for one day
CREATE TABLE IF NOT EXISTS codes(
  code TEXT PRIMARY KEY, until INTEGER NOT NULL, pack TEXT NOT NULL
) STRICT, WITHOUT ROWID;
