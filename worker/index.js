/* THE SERVER OF TETRA ADVENTURE: a small program on Cloudflare Workers, in front of a D1 database.
   The game itself (the page and its pictures) is plain files and never comes through here. Only addresses under /api/ do:

   POST /api/log    what a player has done since the last time, a few seconds after he did it
   POST /api/save   the saved games of this browser. Whose they are says a cookie that no script can read
   GET  /api/save   the way back, for a browser that has forgotten them
   POST /api/code   hands saved games over to another browser: they lie here for a day, under a code
   POST /api/take   gives them to whoever knows the code

   No passwords, no e-mail addresses and no internet addresses are kept. Of every secret only its fingerprint (SHA-256) lies in the database.
   Every value goes into the database as a bound parameter, never as part of a command. Nothing that a player sends is ever shown as a part of a page.
   The tables are in schema.sql. */

const OLD = 'https://sssy8.github.io';          // where the game lived before. From there, and from nowhere else, another page may hand saved games over
const DAY = 86400000, COOKIE = '__Host-tetra', KEEP = 400 * 86400, STAY = 30;          // STAY: so many days an older state of a saved game is kept
const MOST = { log: 360000, save: 90000, code: 600000, take: 200 }, WEIGHT = 30000;          // letters a message may have. WEIGHT: a long one counts as several, so that nobody can fill the database in a few minutes (a saved game has about 3,000, a piece of a log 300)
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
const parse = text => { try { const d = JSON.parse(text); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch { return null; } };
const secretOf = request => (/(?:^|;\s*)__Host-tetra=([0-9a-f]{64})(?:;|$)/.exec(request.headers.get('cookie') || '') || [])[1];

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

async function keepSave(request, env) {
  const d = parse(await read(request, MOST.save));
  if (!goodSender(d)) return say('not a saved game', 400);
  const secret = secretOf(request) || hex(crypto.getRandomValues(new Uint8Array(32))), key = await fingerprint(secret), now = Date.now(), day = Math.floor(now / DAY);
  await env.DB.batch([
    // the first save of a day puts the last state of the day before aside, so that no mistake can wipe out a game for good
    env.DB.prepare('INSERT OR IGNORE INTO saves_before(key,day,version,pack) SELECT key, ?2, version, pack FROM saves WHERE key=?1').bind(key, day),
    env.DB.prepare('DELETE FROM saves_before WHERE key=?1 AND day<?2').bind(key, day - STAY),
    env.DB.prepare(`INSERT INTO saves(key,born,at,device,who,version,pack) VALUES(?1,?2,?2,?3,?4,?5,?6)
      ON CONFLICT(key) DO UPDATE SET at=?2, device=?3, who=?4, version=?5, pack=?6`).bind(key, now, d.id, words(d.who, 120), d.v, d.z),
  ]);
  return say('ok', 200, { 'set-cookie': `${COOKIE}=${secret}; Path=/; Max-Age=${KEEP}; Secure; HttpOnly; SameSite=Strict` });
}

async function giveSave(request, env) {
  const secret = secretOf(request), r = secret && await env.DB.prepare('SELECT pack FROM saves WHERE key=?1').bind(await fingerprint(secret)).first();
  return say(r ? r.pack : '');
}

async function makeCode(request, env, old) {
  const pack = await read(request, MOST.code), more = old ? { 'access-control-allow-origin': OLD, vary: 'origin' } : {};
  if (!pack || !PACK.test(pack)) return say('not a saved game', 400, more);
  const code = letters(old ? 26 : 8), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM codes WHERE until<?1').bind(now),
    env.DB.prepare('INSERT INTO codes(code,until,pack) VALUES(?1,?2,?3)').bind(await fingerprint(code), now + DAY, pack),
  ]);
  return say(code, 200, more);
}

async function takeCode(request, env) {
  const code = (await read(request, MOST.take) || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const r = /^[0-9A-Z]{8}([0-9A-Z]{18})?$/.test(code) && await env.DB.prepare('SELECT pack FROM codes WHERE code=?1 AND until>?2').bind(await fingerprint(code), Date.now()).first();
  return r ? say(r.pack) : say('no such code', 404);
}

const WAYS = { 'POST /api/log': takeLog, 'POST /api/save': keepSave, 'GET /api/save': giveSave, 'POST /api/code': makeCode, 'POST /api/take': takeCode };

export default {
  async fetch(request, env) {
    const url = new URL(request.url), what = `${request.method} ${url.pathname}`, way = Object.hasOwn(WAYS, what) ? WAYS[what] : null;
    if (!way) return say('nothing here', 404);
    // only the game itself may ask, and the old address for the one thing it needs
    const from = request.headers.get('origin'), site = request.headers.get('sec-fetch-site'), old = from === OLD && way === makeCode;
    if (!old && (request.method === 'GET' ? site && site !== 'same-origin' : from !== url.origin)) return say('not from here', 403);
    try {
      // a limit per visitor and minute. His internet address is only the name of the counter and is kept nowhere
      const guard = way === takeCode || way === makeCode ? env.CODES : env.CALLS, ip = request.headers.get('cf-connecting-ip') || 'nobody', size = request.method === 'GET' ? 0 : +(request.headers.get('content-length') || MOST.code);
      if (guard && !(await guard.limit({ key: ip, delta: 1 + Math.min(10, Math.floor(size / WEIGHT)) })).success) return say('too often', 429, old ? { 'access-control-allow-origin': OLD } : {});
      return await way(request, env, old);
    } catch (e) {
      console.error(JSON.stringify({ what, error: String(e && e.message || e).slice(0, 300) }));
      return say('sorry', 500, old ? { 'access-control-allow-origin': OLD } : {});
    }
  },
};
