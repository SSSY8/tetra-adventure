/* THE SERVER OF TETRA ADVENTURE: a small program on Cloudflare Workers, in front of a D1 database.
   The game itself (the page and its pictures) is plain files and never comes through here. Only addresses under /api/ do:

   POST /api/log    what a player has done since the last time, a few seconds after he did it
   POST /api/save   the saved games of this browser. Whose they are says a cookie that no script can read
   GET  /api/save   the way back, for a browser that has forgotten them
   POST /api/code   hands saved games over to another browser: they lie here for a day, under a code
   POST /api/take   gives them to whoever knows the code
   POST /api/play   the players among each other: names, friends, raids. What is wanted stands in the message (do), who asks says the key of the player

   HELD NAMES: the names of those who played before there were players are written down already, with the devices they played on (the designer, 2 Jan 2027: "just record their names in the database and dont let someone else take their names"). Only that device gets the name, or somebody who brings his games along from the old address.

   A PLAYER is one of the three seats of a browser, with a name that exists only once. Whoever joins gets a key for him, 64 signs; it lies in his saved game and nowhere else. A copy of a saved game comes here without its keys, and whoever gets it back gets new ones (players).

   No passwords, no e-mail addresses and no internet addresses are kept. Of every secret only its fingerprint (SHA-256) lies in the database.
   Every value goes into the database as a bound parameter, never as part of a command. Nothing that a player sends is ever shown as a part of a page.
   The tables are in schema.sql. */

const MOVED = '__Host-tetra-moved', OLD = 'https://sssy8.github.io';          // where the game lived before. From there, and from nowhere else, another page may hand saved games over
const DAY = 86400000, COOKIE = '__Host-tetra', KEEP = 400 * 86400, STAY = 30;          // STAY: so many days an older state of a saved game is kept
const MOST = { log: 360000, save: 90000, code: 600000, take: 200, play: 4000 }, WEIGHT = 12000;          // letters a message may have. WEIGHT: a long one counts as several, so that nobody can fill the database in a few minutes (a saved game has about 3,000, a piece of a log 300)
const HERO = /^[a-z]{2,16}$/, CARD = /^[a-z0-9:~+*!^%_-]{2,64}$/, SHAPE = /^[a-z0-9-]{1,40}$/, ID = /^[a-z0-9]{12}$/, KEY = /^[0-9a-f]{64}$/;
const FRIENDS = 50, ASKED = 20, KEYS = 12, HIRES = 3, ADS = 24, FEE = [5, 150];          // HIRES: so many raids a day a player can be hired for
const PACK = /^[ZP][A-Za-z0-9+/]{2,}={0,2}$/, KINDS = ['fight', 'mini', 'bought'], ENDS = ['w', 'l', 'd', 'x', 'b'];

const say = (text, status = 200, more = {}) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', ...more } });
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const fingerprint = async secret => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
const number = (v, max) => Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0;
const signed = v => Number.isFinite(v) ? Math.min(9999, Math.max(-9999, Math.round(v))) : null;
const words = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';

/* a code to be read and typed by people: no 0 and O, no 1, I and L. Every letter is equally likely */
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function letters(n) {
  let s = '';
  while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) if (b < 248 && s.length < n) s += LETTERS[b % 31];
  return s;
}

/* the message, or null if it is longer than it may be. It stops reading there */
async function read(request, max) {
  if (!request.body || +(request.headers.get('content-length') || 0) > max) return null;
  const parts = []; let n = 0;
  for await (const part of request.body) { n += part.byteLength; if (n > max) return null; parts.push(part); }
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}
const parseList = t => { try { const l = JSON.parse(t); return Array.isArray(l) ? l : []; } catch { return []; } };
const parse = text => { try { const d = JSON.parse(text); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch { return null; } };
const secret = () => hex(crypto.getRandomValues(new Uint8Array(32))), secretOf = request => (/(?:^|;\s*)__Host-tetra=([0-9a-f]{64})(?:;|$)/.exec(request.headers.get('cookie') || '') || [])[1];

const goodSender = d => d && typeof d.id === 'string' && /^[a-z0-9]{1,16}$/.test(d.id) && typeof d.v === 'string' && /^[0-9a-z.]{1,12}$/.test(d.v) && typeof d.z === 'string' && PACK.test(d.z);

async function takeLog(request, env) {
  const d = parse(await read(request, MOST.log));
  if (!goodSender(d)) return say('not a play log', 400);
  const now = Date.now(), seat = number(d.seat, 9), player = words(d.name, 24);
  const rows = (Array.isArray(d.rows) ? d.rows.slice(0, 600) : []).filter(r => Array.isArray(r) && KINDS.includes(r[1]) && ENDS.includes(r[5])).map(r => [number(r[0], 4e12), r[1], words(r[2], 40), words(r[3], 60), words(r[4], 60), r[5], number(r[6], 9999), number(r[7], 1e6), signed(r[8]), signed(r[9])]);
  const jobs = [env.DB.prepare('INSERT INTO log(at,device,seat,player,version,first,lines,pack) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)').bind(now, d.id, seat, player, d.v, number(d.from, 1e7), number(d.n, 1e5), d.z)];
  // one command for all of them. The same fight coming twice (an answer got lost) is written once
  if (rows.length) jobs.push(env.DB.prepare(`INSERT OR IGNORE INTO events(at,device,seat,player,version,kind,what,name,result,ended,try,seconds,mine,his)
    SELECT j.value->>0, ?1, ?2, ?3, ?4, j.value->>1, j.value->>2, j.value->>3, j.value->>4, j.value->>5, j.value->>6, j.value->>7, j.value->>8, j.value->>9 FROM json_each(?5) j`).bind(d.id, seat, player, d.v, JSON.stringify(rows)));
  await env.DB.batch(jobs);
  return say('ok');
}

/* ---------- the copy of the saved games ---------- */
// the keys that came along with a copy: {player: key}. Only what is true is written down, as a list of players. before: the players of the last copy of this browser. They stay, even if their key has gone in the meantime
async function ownersOf(keys, env, before) {
  const L = Object.entries(keys && typeof keys === 'object' && !Array.isArray(keys) ? keys : {}).filter(([id, k]) => ID.test(id) && (KEY.test(k) || k === '')).slice(0, 3); if (!L.length) return '[]';
  const had = parseList(before), prints = await Promise.all(L.map(q => fingerprint(q[1]))), r = await env.DB.prepare('SELECT hash,player FROM keys WHERE hash IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(prints)).all();
  return JSON.stringify(L.filter((q, i) => had.includes(q[0]) || r.results.some(x => x.hash === prints[i] && x.player === q[0])).map(q => q[0]));
}
// new keys for the players of a copy: every browser has its own one, the oldest beyond KEYS go
async function newKeys(list, env) {
  const L = parseList(list || '[]').filter(id => ID.test(id)).slice(0, 3), out = {}, jobs = [], now = Date.now();
  for (const id of L) { const k = secret(); out[id] = k; jobs.push(env.DB.prepare('INSERT INTO keys(hash,player,at) VALUES(?1,?2,?3)').bind(await fingerprint(k), id, now), env.DB.prepare('DELETE FROM keys WHERE player=?1 AND hash NOT IN (SELECT hash FROM keys WHERE player=?1 ORDER BY at DESC LIMIT ?2)').bind(id, KEYS)); }
  if (jobs.length) await env.DB.batch(jobs);
  return out;
}

async function keepSave(request, env) {
  const d = parse(await read(request, MOST.save));
  if (!goodSender(d)) return say('not a saved game', 400);
  const own = secretOf(request) || secret(), key = await fingerprint(own), now = Date.now(), day = Math.floor(now / DAY), had = await env.DB.prepare('SELECT players FROM saves WHERE key=?1').bind(key).first();
  await env.DB.batch([
    // the first save of a day puts the last state of the day before aside, so that no mistake can wipe out a game for good
    env.DB.prepare('INSERT OR IGNORE INTO saves_before(key,day,version,pack) SELECT key, ?2, version, pack FROM saves WHERE key=?1').bind(key, day),
    env.DB.prepare('DELETE FROM saves_before WHERE key=?1 AND day<?2').bind(key, day - STAY),
    env.DB.prepare(`INSERT INTO saves(key,born,at,device,who,version,pack,players) VALUES(?1,?2,?2,?3,?4,?5,?6,?7)
      ON CONFLICT(key) DO UPDATE SET at=?2, device=?3, who=?4, version=?5, pack=?6, players=?7`).bind(key, now, d.id, words(d.who, 120), d.v, d.z, await ownersOf(d.keys, env, had && had.players)),
  ]);
  return say('ok', 200, { 'set-cookie': `${COOKIE}=${own}; Path=/; Max-Age=${KEEP}; Secure; HttpOnly; SameSite=Strict` });
}

async function giveSave(request, env) {
  const own = secretOf(request), r = own && await env.DB.prepare('SELECT pack,players FROM saves WHERE key=?1').bind(await fingerprint(own)).first();
  return say(r ? JSON.stringify({ z: r.pack, keys: await newKeys(r.players, env) }) : '');
}

async function makeCode(request, env, old) {
  const more = old ? { 'access-control-allow-origin': OLD, vary: 'origin' } : {}, body = await read(request, MOST.code), d = old || body && PACK.test(body) ? { z: body } : parse(body);          // the old address knows no players and sends the bare pack
  if (!d || typeof d.z !== 'string' || !PACK.test(d.z)) return say('not a saved game', 400, more);
  const code = letters(old ? 26 : 8), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM codes WHERE until<?1').bind(now),
    env.DB.prepare('INSERT INTO codes(code,until,pack,players) VALUES(?1,?2,?3,?4)').bind(await fingerprint(code), now + DAY, d.z, await ownersOf(d.keys, env)),
  ]);
  return say(code, 200, more);
}

async function takeCode(request, env) {
  const code = (await read(request, MOST.take) || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const r = /^[0-9A-Z]{8}([0-9A-Z]{18})?$/.test(code) && await env.DB.prepare('SELECT pack,players FROM codes WHERE code=?1 AND until>?2').bind(await fingerprint(code), Date.now()).first();
  // whoever comes with games from the old address keeps the code for an hour, where no script can read it: it opens his old name (mayHave)
  return r ? say(JSON.stringify({ z: r.pack, keys: await newKeys(r.players, env) }), 200, code.length > 8 ? { 'set-cookie': `${MOVED}=${code}; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict` } : {}) : say('no such code', 404);
}

/* ---------- the players among each other ---------- */
// how a name is compared: without capitals, accents, spaces and signs. So Lisa, LISA and Li-sa are the same
const fold = name => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .'’_-]*$/u, plain = name => typeof name === 'string' ? name.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
// names that belong to nobody, and words that no name may contain (numbers read as letters). Strangers see these names, children among them
const KEPT = new Set('admin administrator moderator mod support staff official system server tetra tetraadventure tetraseasons orin sageorin aurora eclipse duskmane mayor mayorflint claude anthropic y8 nobody anonymous player newplayer testplayer you me'.split(' '));
// RUDE: nowhere in a name. SOFT: not as a word of its own, because they are parts of good names as well (Yoshito, Grape, Hancock, Monique, Conor)
const RUDE = 'fuck cunt bitch whore slut nigg fagg pussy penis vagina porn sexy blowjob rapist hitler holocaust kkk retard tranny chink jizz milf paedo molest suicide killyou killme bullshit shithead dickhead bastard salope encule connard batard merde arschloch fotze hurensohn wichser schlampe pendejo mierda cabron maricon'.split(' ');
const SOFT = new Set('shit shitty rape anal dick dicks cock cocks spic kike wank wanker pute puta nique nazi nazis pedo ass arse asshole tit tits cum fag fags sex gay homo sperm hoe coon cono negro'.split(' ')), asLetters = f => f.replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/8/g, 'b');
const okName = name => { const n = [...name].length, f = fold(name), l = asLetters(f), parts = name.split(/[^\p{L}\p{N}\p{M}]+/u).map(q => asLetters(fold(q))); return n >= 2 && n <= 14 && NAME.test(name) && [...f].length >= 2 && !KEPT.has(f) && !RUDE.some(w => f.includes(w) || l.includes(w)) && !SOFT.has(l) && !parts.some(q => SOFT.has(q)); };

const answer = o => say(JSON.stringify(o)), lowId = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => 'abcdefghjkmnpqrstuvwxyz234567'[b % 29]).join('');
// what a player shows of himself. Whatever isn't what it should be is left out
const look = d => [typeof d.hero === 'string' && HERO.test(d.hero) ? d.hero : 'mira', typeof d.fit === 'string' && /^[a-z-]{2,20}$/.test(d.fit) ? d.fit : '', Math.max(1, number(d.level, 999)), number(d.won, 9999), typeof d.card === 'string' && CARD.test(d.card) ? d.card : null, typeof d.shape === 'string' && SHAPE.test(d.shape) ? d.shape : null, JSON.stringify((Array.isArray(d.deck) ? d.deck : []).filter(e => typeof e === 'string' && CARD.test(e)).slice(0, 9))];
// what stands on his public page besides: title, class, class level, and his last fight with the cards and shapes he had in it. Only keys, the page knows the words
const moreOf = d => { const u = d.used && typeof d.used === 'object' ? d.used : null, word = (v, re) => typeof v === 'string' && re.test(v) ? v : '', list = (l, re, n) => (Array.isArray(l) ? l : []).filter(e => word(e, re)).slice(0, n); return JSON.stringify({ t: word(d.title, /^[a-z0-9-]{1,16}$/), c: word(d.cls, /^[a-z]{2,12}$/), l: number(d.clsl, 99), ...(u ? { u: { d: list(u.d, CARD, 9), s: list(u.s, SHAPE, 6), f: word(u.f, /^#?[a-z0-9-]{1,30}$/), w: number(u.w, 2), a: number(u.a, 9999), b: number(u.b, 9999) } } : {}) }); };
// his last fight stays on his page until there is a newer one. A game that says nothing of a fight (none since he has the version that writes it down, or a new game) doesn't wipe it out: his page would be empty (the designer, 2 Jan 2027, 1250: "Why cant we see lisa's deck in the rankings")
const KEEP_FIGHT = n => `CASE WHEN COALESCE(json_extract(?${n},'$.u.f'),'')='' AND COALESCE(json_extract(more,'$.u.f'),'')<>'' THEN json_set(?${n},'$.u',json(json_extract(more,'$.u'))) ELSE ?${n} END`;
const today = () => Math.floor(Date.now() / DAY) * DAY;

// a held name: is it him? One of his devices (the page says which it is, and the last copy of its games says so too). Each of them gets a key for the same player: somebody who played on his phone and on his computer under one name stays one player. As long as nobody has come yet (used), also whoever has just brought his games along from the old address
const HELD = 'SELECT p.id, h.devices, EXISTS(SELECT 1 FROM keys k WHERE k.player=p.id) used FROM players p LEFT JOIN held h ON h.player=p.id WHERE p.fold=?1';
async function mayHave(held, d, env, request) {
  const list = parseList(held.devices), own = secretOf(request), moved = (/(?:^|;\s*)__Host-tetra-moved=([0-9A-Z]{26})(?:;|$)/.exec(request.headers.get('cookie') || '') || [])[1];
  if (typeof d.device === 'string' && list.includes(d.device)) return true;
  const r = own && await env.DB.prepare('SELECT device FROM saves WHERE key=?1').bind(await fingerprint(own)).first(); if (r && list.includes(r.device)) return true;
  return !!(!held.used && moved && await env.DB.prepare('SELECT 1 FROM codes WHERE code=?1 AND until>?2').bind(await fingerprint(moved), Date.now()).first());
}
const DO = {
  // THE PUBLIC PAGE of a player (the designer, 2 Jan 2027: "build public player profiles too, so we can see their card, level, class, class level, last cards and shapes used, etc, and of course button to make a friend request"). Everybody may read it. Whoever says his key learns how he stands to him (state)
  async profile(d, env) { const f = fold(plain(d.name)), one = (sql, ...v) => env.DB.prepare(sql).bind(...v).first(), p = f && await one('SELECT id,name,hero,fit,level,won,card,shape,best,far,more FROM players WHERE fold=?1', f); if (!p) return { no: 'nobody' };
    const k = typeof d.key === 'string' && KEY.test(d.key) && await one('SELECT player FROM keys WHERE hash=?1', await fingerprint(d.key)), me = k && k.player, r = me && me !== p.id && await one('SELECT a,ok FROM friends WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)', me, p.id);
    const state = !me ? '' : me === p.id ? 'me' : !r || r.ok === -2 || r.ok < 0 && r.a !== me ? 'none' : r.ok === 1 ? 'friend' : r.a === me ? 'asked' : 'asks', { id, more, ...q } = p; return { ...q, more: parse(more) || {}, state, ...(state === 'friend' ? { id } : {}) }; },
  // THE RANKING on the first page (the designer, 2 Jan 2027: "can you add player rankings on the homepage, with their names? showing highest character level, and highest map reached"). best: the highest level a player has ever had · far: the furthest map, a number that grows with the way, the page knows the names. Whoever has won nothing yet isn't in it. mine: the players of this browser, with their places, also far down
  async top(d, env) { const order = 'best DESC, far DESC, won DESC, born', mine = (Array.isArray(d.mine) ? d.mine : []).filter(id => typeof id === 'string' && ID.test(id)).slice(0, 3);
    const [l, m] = await env.DB.batch([env.DB.prepare(`SELECT id,name,hero,best,far,won FROM players WHERE won>0 ORDER BY ${order} LIMIT 50`), env.DB.prepare(`SELECT p.id,p.name,p.hero,p.best,p.far,p.won, 1+(SELECT COUNT(*) FROM players q WHERE q.won>0 AND (q.best>p.best OR q.best=p.best AND (q.far>p.far OR q.far=p.far AND (q.won>p.won OR q.won=p.won AND q.born<p.born)))) place FROM players p WHERE p.won>0 AND p.id IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify(mine))]);
    const show = ({ id, best, ...q }) => ({ ...q, level: best, ...(mine.includes(id) ? { me: 1 } : {}) }); return { list: l.results.map(show), mine: m.results.map(show) }; },
  // is this name free? Also for somebody who is still writing it
  async name(d, env, ip, request) { const name = plain(d.name); if (!okName(name)) return { no: 'bad' }; const r = await env.DB.prepare(HELD).bind(fold(name)).first(), mine = Array.isArray(d.mine) ? d.mine : []; return !r ? { ok: 1 } : mine.includes(r.id) ? { ok: 1, is: r.id } : r.devices && await mayHave(r, d, env, request) ? { ok: 1 } : { no: r.devices && !r.used ? 'held' : 'taken' }; },          // mine: the players of this browser. is: it is one of them
  // a free name for somebody who doesn't want to think of one
  async idea(d, env) { const base = plain(d.name).slice(0, 10) || 'Hero', L = Array.from({ length: 6 }, (_, i) => `${base} ${(crypto.getRandomValues(new Uint32Array(1))[0] % (i < 3 ? 90 : 900)) + (i < 3 ? 10 : 100)}`), r = await env.DB.prepare('SELECT fold FROM players WHERE fold IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(L.map(fold))).all(), had = r.results.map(q => q.fold); return { name: okName(base) ? L.find(n => !had.includes(fold(n))) || '' : '' }; },
  async join(d, env, ip, request) { const name = plain(d.name); if (!okName(name)) return { no: 'bad' }; if (env.CODES && !(await env.CODES.limit({ key: ip, delta: 3 })).success) return { no: 'often' }; const id = lowId(), key = secret(), now = Date.now();
    const r = await env.DB.prepare('INSERT INTO players(id,name,fold,hero,fit,level,won,card,shape,deck,born,seen,best,far,more) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11,?6,?12,?13) ON CONFLICT(fold) DO NOTHING').bind(id, name, fold(name), ...look(d), now, number(d.far, 99), moreOf(d)).run();
    if (!r.meta.changes) {          // somebody has it. Or it is held, and here he is
      const h = await env.DB.prepare(HELD).bind(fold(name)).first(); if (!h || !h.devices) return { no: 'taken' }; if (!await mayHave(h, d, env, request)) return { no: h.used ? 'taken' : 'held' };
      const jobs = [env.DB.prepare('INSERT INTO keys(hash,player,at) VALUES(?1,?2,?3)').bind(await fingerprint(key), h.id, now)]; if (!h.used) jobs.push(env.DB.prepare(`UPDATE players SET name=?2, hero=?3, fit=?4, level=?5, won=?6, card=?7, shape=?8, deck=?9, seen=?10, best=MAX(best,?5), far=MAX(far,?11), more=${KEEP_FIGHT(12)} WHERE id=?1`).bind(h.id, name, ...look(d), now, number(d.far, 99), moreOf(d)));
      await env.DB.batch(jobs); return { id: h.id, key, name }; }
    await env.DB.prepare('INSERT INTO keys(hash,player,at) VALUES(?1,?2,?3)').bind(await fingerprint(key), id, now).run(); return { id, key, name }; },
};
const MINE = {
  async rename(d, env, me, request) { const name = plain(d.name); if (!okName(name)) return { no: 'bad' }; const had = await env.DB.prepare(HELD).bind(fold(name)).first();
    if (had && had.id !== me) { if (!had.devices || had.used) return { no: 'taken' }; if (!await mayHave(had, d, env, request)) return { no: 'held' }; await env.DB.batch([env.DB.prepare('DELETE FROM held WHERE player=?1').bind(had.id), env.DB.prepare('DELETE FROM players WHERE id=?1').bind(had.id)]); }
    try { await env.DB.prepare('UPDATE players SET name=?2, fold=?3 WHERE id=?1').bind(me, name, fold(name)).run(); } catch (e) { if (/UNIQUE/i.test(String(e && e.message))) return { no: 'taken' }; throw e; } return { ok: 1, name }; },
  // how the player looks now, and what is new for him: who asks for his friendship, and who has taken him along to a raid
  async tell(d, env, me) { const on = d.ad ? 1 : 0, fee = Math.min(FEE[1], Math.max(FEE[0], number(d.fee, 999))); await env.DB.prepare(`UPDATE players SET hero=?2, fit=?3, level=?4, won=?5, card=?6, shape=?7, deck=?8, ad=?9, fee=?10, says=?11, seen=?12, best=MAX(best,?4), far=MAX(far,?13), more=${KEEP_FIGHT(14)} WHERE id=?1`).bind(me, ...look(d), on, fee, number(d.says, 99), Date.now(), number(d.far, 99), moreOf(d)).run(); return MINE.news(d, env, me); },
  async news(d, env, me) { const [a, n, h] = await env.DB.batch([env.DB.prepare('SELECT p.name FROM friends f JOIN players p ON p.id=f.a WHERE f.b=?1 AND f.ok=0 ORDER BY f.at DESC LIMIT 20').bind(me), env.DB.prepare('SELECT COUNT(*) n FROM friends WHERE (a=?1 OR b=?1) AND ok=1').bind(me), env.DB.prepare('SELECT h.id,h.boss,h.fee,h.won,p.name,p.hero,p.fit FROM hires h LEFT JOIN players p ON p.id=h.who WHERE h.owner=?1 AND h.told=0 ORDER BY h.id LIMIT 20').bind(me)]); return { asks: a.results.map(q => q.name), friends: n.results[0].n, hires: h.results }; },
  async paid(d, env, me) { await env.DB.prepare('UPDATE hires SET told=1 WHERE owner=?1 AND told=0 AND id<=?2').bind(me, number(d.upto, 1e12)).run(); return { ok: 1 }; },
  // FRIENDS: both have to want it. a has asked b · ok 1: they are friends, 0: not answered yet, -1: b has said no (a is told nothing, and nobody can ask b again and again), -2: and a has taken it back
  async friends(d, env, me) { const r = await env.DB.prepare(`SELECT f.a=?1 mine, f.ok, p.id, p.name, p.hero, p.fit, p.level, p.won, p.card, p.shape FROM friends f JOIN players p ON p.id=CASE WHEN f.a=?1 THEN f.b ELSE f.a END WHERE (f.a=?1 AND f.ok>-2) OR (f.b=?1 AND f.ok>=0) ORDER BY f.ok=1, p.seen DESC LIMIT 120`).bind(me).all();
    return { list: r.results.map(({ mine, ok, card, shape, won, ...q }) => ok === 1 ? { ...q, won, card, shape, state: 'friend' } : { ...q, state: mine ? 'asked' : 'asks' }) }; },
  async befriend(d, env, me) { const f = fold(plain(d.name)), who = f && await env.DB.prepare('SELECT id,name FROM players WHERE fold=?1').bind(f).first(); if (!who) return { no: 'nobody' }; if (who.id === me) return { no: 'self' }; const name = who.name, pair = (sql, ...more) => env.DB.prepare(sql).bind(me, who.id, ...more);
    const r = await pair('SELECT a,ok FROM friends WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)').first(); if (r && r.ok === 1) return { no: 'already', name };
    if (r && r.a === me) { if (r.ok === -2) await pair('UPDATE friends SET ok=-1 WHERE a=?1 AND b=?2').run(); return r.ok === -2 ? { ok: 'asked', name } : { no: 'asked', name }; }
    const n = await env.DB.prepare('SELECT COALESCE(SUM(ok=1),0) yes, COALESCE(SUM(a=?1 AND ok<1),0) open FROM friends WHERE a=?1 OR b=?1').bind(me).first(); if (n.yes >= FRIENDS || n.open >= ASKED) return { no: 'full' };
    if (r && r.ok > -2) { await pair('UPDATE friends SET ok=1, at=?3 WHERE a=?2 AND b=?1', Date.now()).run(); return { ok: 'friends', name }; }
    if (r) await pair('DELETE FROM friends WHERE a=?2 AND b=?1').run(); await pair('INSERT OR IGNORE INTO friends(a,b,at,ok) VALUES(?1,?2,?3,0)', Date.now()).run(); return { ok: 'asked', name }; },
  async answer(d, env, me) { if (!ID.test(d.who)) return { no: 'nobody' }; const pair = sql => env.DB.prepare(sql).bind(me, d.who);
    if (d.yes) { const n = await env.DB.prepare('SELECT COUNT(*) n FROM friends WHERE (a=?1 OR b=?1) AND ok=1').bind(me).first(); if (n.n >= FRIENDS) return { no: 'full' }; await pair('UPDATE friends SET ok=1 WHERE a=?2 AND b=?1 AND ok=0').run(); }
    else await env.DB.batch([pair('DELETE FROM friends WHERE ok=1 AND ((a=?1 AND b=?2) OR (a=?2 AND b=?1))'), pair('UPDATE friends SET ok=-1 WHERE a=?2 AND b=?1 AND ok=0'), pair('DELETE FROM friends WHERE a=?1 AND b=?2 AND ok=0'), pair('UPDATE friends SET ok=-2 WHERE a=?1 AND b=?2 AND ok=-1')]);
    return MINE.friends(d, env, me); },
  // the board at the inn: who offers himself, has been here in the last 30 days and has raids left today. Friends first, then whoever was here last
  async ads(d, env, me) { const r = await env.DB.prepare(`SELECT p.id, p.name, p.hero, p.fit, p.level, p.won, p.card, p.shape, p.deck, p.fee, p.says, EXISTS(SELECT 1 FROM friends f WHERE f.ok=1 AND ((f.a=?1 AND f.b=p.id) OR (f.b=?1 AND f.a=p.id))) friend FROM players p
      WHERE p.ad=1 AND p.id<>?1 AND p.seen>?2 AND (SELECT COUNT(*) FROM hires h WHERE h.owner=p.id AND h.at>=?3)<?4 ORDER BY friend DESC, p.seen DESC LIMIT ?5`).bind(me, Date.now() - 30 * DAY, today(), HIRES, ADS).all(); return { list: r.results.map(q => ({ ...q, deck: parseList(q.deck) })) }; },
  // a raid is over: whoever was hired for it gets what he asks for
  async raid(d, env, me) { const L = (Array.isArray(d.who) ? d.who : []).filter(id => ID.test(id) && id !== me).slice(0, 2); if (!L.length) return { ok: 0 }; const boss = typeof d.boss === 'string' && SHAPE.test(d.boss) ? d.boss : '', now = Date.now();
    const mine = await env.DB.prepare('SELECT COUNT(*) n FROM hires WHERE who=?1 AND at>=?2').bind(me, today()).first(); if (mine.n >= 40) return { ok: 0 };          // nobody plays twenty raids a day
    const r = await env.DB.batch(L.map(id => env.DB.prepare('INSERT INTO hires(at,owner,who,boss,fee,won,told) SELECT ?1, id, ?2, ?3, fee, ?4, 0 FROM players WHERE id=?5 AND (SELECT COUNT(*) FROM hires h WHERE h.owner=?5 AND h.at>=?6)<?7').bind(now, me, boss, d.won ? 1 : 0, id, today(), HIRES))); return { ok: r.reduce((n, q) => n + q.meta.changes, 0) }; },
};
async function play(request, env, old, ip) {
  const d = parse(await read(request, MOST.play)); if (!d || typeof d.do !== 'string') return say('what?', 400);
  if (Object.hasOwn(DO, d.do)) return answer(await DO[d.do](d, env, ip, request));
  if (!Object.hasOwn(MINE, d.do)) return say('what?', 400);
  const r = KEY.test(d.key) && await env.DB.prepare('SELECT player FROM keys WHERE hash=?1').bind(await fingerprint(d.key)).first(); if (!r) return answer({ no: 'key' });
  return answer(await MINE[d.do](d, env, r.player, request));
}

const WAYS = { 'POST /api/log': takeLog, 'POST /api/save': keepSave, 'GET /api/save': giveSave, 'POST /api/code': makeCode, 'POST /api/take': takeCode, 'POST /api/play': play };

export default {
  async fetch(request, env) {
    const url = new URL(request.url), what = `${request.method} ${url.pathname}`, way = Object.hasOwn(WAYS, what) ? WAYS[what] : null;
    if (!way) return say('nothing here', 404);
    // only the game itself may ask, and the old address for the one thing it needs
    const from = request.headers.get('origin'), site = request.headers.get('sec-fetch-site'), old = from === OLD && way === makeCode;
    if (!old && (request.method === 'GET' ? site && site !== 'same-origin' : from !== url.origin)) return say('not from here', 403);
    try {
      // a limit per visitor and minute. His internet address is only the name of the counter and is kept nowhere
      const guard = way === takeCode || way === makeCode ? env.CODES : way === play ? env.TALKS : env.CALLS, ip = request.headers.get('cf-connecting-ip') || 'nobody', size = request.method === 'GET' ? 0 : +(request.headers.get('content-length') || MOST.code);
      if (guard && !(await guard.limit({ key: ip, delta: 1 + Math.min(10, Math.floor(size / WEIGHT)) })).success) return say('too often', 429, old ? { 'access-control-allow-origin': OLD } : {});
      return await way(request, env, old, ip);
    } catch (e) {
      console.error(JSON.stringify({ what, error: String(e && e.message || e).slice(0, 300) }));
      return say('sorry', 500, old ? { 'access-control-allow-origin': OLD } : {});
    }
  },
};
