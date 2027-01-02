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
  key TEXT PRIMARY KEY, born INTEGER NOT NULL, at INTEGER NOT NULL, device TEXT NOT NULL, who TEXT NOT NULL, version TEXT NOT NULL, pack TEXT NOT NULL, players TEXT NOT NULL DEFAULT '[]'
) STRICT, WITHOUT ROWID;

-- how they were at the end of the last days, in case something goes wrong
CREATE TABLE IF NOT EXISTS saves_before(
  key TEXT NOT NULL, day INTEGER NOT NULL, version TEXT NOT NULL, pack TEXT NOT NULL, PRIMARY KEY(key, day)
) STRICT, WITHOUT ROWID;

-- saved games on their way to another browser, for one day
CREATE TABLE IF NOT EXISTS codes(
  code TEXT PRIMARY KEY, until INTEGER NOT NULL, pack TEXT NOT NULL, players TEXT NOT NULL DEFAULT '[]'
) STRICT, WITHOUT ROWID;

-- THE PLAYERS (the designer, 2 Jan 2027, 1240: "it requires building a database of players and forcing unique names"): every seat of every browser that has joined. fold: the name without capitals, accents, spaces and signs, it exists only once.
-- card, shape: the star card and the star shape · deck: the cards he plays with · ad, fee, says: whether he offers himself for raids, for how much, and which line he says · best, far: the highest level and the furthest map there ever were, for the ranking · more: title, class and last fight, for his public page
CREATE TABLE IF NOT EXISTS players(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, fold TEXT NOT NULL UNIQUE, hero TEXT NOT NULL, fit TEXT NOT NULL, level INTEGER NOT NULL, won INTEGER NOT NULL, card TEXT, shape TEXT, deck TEXT NOT NULL,
  ad INTEGER NOT NULL DEFAULT 0, fee INTEGER NOT NULL DEFAULT 0, says INTEGER NOT NULL DEFAULT 0, born INTEGER NOT NULL, seen INTEGER NOT NULL,
  best INTEGER NOT NULL DEFAULT 1, far INTEGER NOT NULL DEFAULT 0, more TEXT NOT NULL DEFAULT '{}'
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS players_best ON players(best DESC, far DESC, won DESC, born) WHERE won>0;
CREATE INDEX IF NOT EXISTS players_ad ON players(seen) WHERE ad=1;

-- who may speak for a player: the fingerprint of a key, one for every browser he plays in
CREATE TABLE IF NOT EXISTS keys(hash TEXT PRIMARY KEY, player TEXT NOT NULL, at INTEGER NOT NULL) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS keys_player ON keys(player);

-- a has asked b for his friendship, ok: b has said yes
CREATE TABLE IF NOT EXISTS friends(a TEXT NOT NULL, b TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, PRIMARY KEY(a, b)) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS friends_b ON friends(b);

-- who has taken whom along to a raid. told: the owner has got his coins
CREATE TABLE IF NOT EXISTS hires(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, owner TEXT NOT NULL, who TEXT NOT NULL, boss TEXT NOT NULL, fee INTEGER NOT NULL, won INTEGER NOT NULL, told INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS hires_owner ON hires(owner, at);
CREATE INDEX IF NOT EXISTS hires_who ON hires(who, at);

-- names of players who have not come yet: nobody else gets them. devices: where they played before (the page's own number of the browser)
CREATE TABLE IF NOT EXISTS held(player TEXT PRIMARY KEY, devices TEXT NOT NULL) STRICT, WITHOUT ROWID;
