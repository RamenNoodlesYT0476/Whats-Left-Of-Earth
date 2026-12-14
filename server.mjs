#!/usr/bin/env node
// Whats Left of Earth online server: serves the game to any browser and runs every online match:
// public siege and arena rooms, the duel queue, and rooms players host with a code. No dependencies.
//
//   node ~/Games/vibes/ashfall/server.mjs            (port 8420; on a host, PORT or SERVER_PORT)
//   PUBLIC_ADDR=play.example.com:25565 node server.mjs   (the address invite links use)
//   DEV=1 node server.mjs                             (allow the developer powers and weapons online)
//
// The server owns the fight: clients send their input, the server runs the match 60 times a second and
// sends everyone a snapshot 20 times a second.
//
// WHERE THE RULES LIVE: in index.html, between // SIM-BEGIN and // SIM-END (powers, maps, modes, bots).
// This server loads that block at start and runs it, so there is no second copy to keep in step:
// edit index.html, restart the server. This file is only rooms, queues, the lobby and the network.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// host.json (only on the hosted server, written by update-bloom.sh) names the port the host forwards and the
// address players use: {"port": 3262, "public": "76.164.197.228:3262"}. It beats what the launcher guesses.
let HOST = {};
try { HOST = JSON.parse(fs.readFileSync(path.join(HERE, 'host.json'), 'utf8')); } catch {}
if (HOST.public) process.env.PUBLIC_ADDR = HOST.public;
const PORT = Number(process.env.PORT ?? HOST.port ?? process.env.SERVER_PORT ?? 8420);
const DEV = process.env.DEV === '1' || process.argv.includes('--dev');

function loadSim() {
  const html = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
  const from = html.indexOf('// SIM-BEGIN'), to = html.indexOf('// SIM-END');
  if (from < 0 || to < 0) throw new Error('index.html has no SIM-BEGIN / SIM-END block');
  return new Function(html.slice(from, to) + '\nreturn SIM;')();
}
const SIM = loadSim();
// which build of the game this server has: every client compares it to its own and offers an update when it differs
// Also every patch (so a returning player sees all they missed) and a hash of each file the game is made of (so the
// updater fetches every one that changed, not just the page).
const CLIENT_FILES = { 'index.html': path.join(HERE, 'index.html'), 'icon.svg': path.join(HERE, 'icon.svg'),
  'three.min.js': fs.existsSync(path.join(HERE, 'three.min.js')) ? path.join(HERE, 'three.min.js') : path.join(HERE, '..', 'three.min.js') };
const BUILD_INFO = (() => {
  const html = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
  const build = html.match(/const BUILD = '([\w-]*)';/)?.[1] ?? '';
  const list = html.slice(html.indexOf('const PATCHES = ['));
  const patches = [...list.slice(0, Math.max(0, list.indexOf('\n];'))).matchAll(/\{ v: '([^']+)', date: '([^']*)', title: '((?:[^'\\]|\\.)*)'/g)]
    .map(m => ({ v: m[1], date: m[2], title: m[3].replace(/\\'/g, "'") }));
  const files = {};
  for (const [name, file] of Object.entries(CLIENT_FILES)) { try { files[name] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16); } catch {} }
  // v and title go last: older copies of update-client.sh read the last "v" and "title" in this JSON
  return { build, patches, files, v: patches[0]?.v ?? '', title: patches[0]?.title ?? '' };
})();
const BUILD_SLIM = { build: BUILD_INFO.build, v: BUILD_INFO.v, title: BUILD_INFO.title };   // what the lobby repeats; the full list is at /build.json
const TICK = 1 / 60, SEND = 1 / 20;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;

let nextId = 1000001;                                // above every bot id (100000–999999)
const clients = new Set();
const duelQueue = [];
const rooms = new Set();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LAN = process.env.PUBLIC_ADDR ? [process.env.PUBLIC_ADDR] : Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => `${a.address}:${PORT}`);
function newCode() {
  for (;;) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (![...rooms].some(r => r.code === code)) return code;
  }
}
// Online, a mastery bonus counts only as far as the server has seen it earned: signed-in players get up to the
// level their online minutes with that power (recorded here, in the account) allow; guests play without bonuses.
function kitFor(kit, c) {
  if (c) c.rawKit = kit;
  const out = SIM.cleanKit(kit, DEV || !!c?.dev);
  if (c?.dev) return out;                                            // developer accounts are maxed out: their mastery counts in full
  for (const n of Object.keys(out.mastery)) {
    const cap = c?.account ? SIM.masteryByMinutes((c.account.vplay?.[n] ?? 0) / 60) : 0;
    if (out.mastery[n] > cap) { if (cap) out.mastery[n] = cap; else delete out.mastery[n]; }
  }
  return out;
}

// ---------------------------------------------------------------- accounts: logins and saved progress
// Stored in data/accounts.json beside this file (DATA_DIR to move it). Passwords are salted scrypt
// hashes; login tokens are kept only as hashes. Accounts holding the developer key get the developer
// powers and weapons; the names in DEV_ACCOUNTS (default RAMENNOODLES) can only be registered with it.
const DATA = process.env.DATA_DIR ?? path.join(HERE, 'data');
fs.mkdirSync(DATA, { recursive: true });
const ACC_FILE = path.join(DATA, 'accounts.json');
let accounts = {};
try { accounts = JSON.parse(fs.readFileSync(ACC_FILE, 'utf8')); } catch {}
// renamed powers: verified playtime moves to the new name (Devastation became Devastator)
for (const acc of Object.values(accounts)) { const v = acc.vplay; if (v?.DEVASTATION != null) { v.DEVASTATOR = (v.DEVASTATOR ?? 0) + v.DEVASTATION; delete v.DEVASTATION; } }
const DEV_NAMES = (process.env.DEV_ACCOUNTS ?? 'RAMENNOODLES').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
const DEV_KEY = process.env.DEV_KEY ?? (() => {
  const f = path.join(DATA, 'devkey.txt');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch {}
  const k = crypto.randomBytes(12).toString('base64url');
  fs.writeFileSync(f, k + '\n', { mode: 0o600 });
  console.log(`  generated a developer key in ${f}`);
  return k;
})();
let accountsDirty = false;
function flushAccounts() {
  if (!accountsDirty) return;
  const tmp = ACC_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(accounts)); fs.renameSync(tmp, ACC_FILE); accountsDirty = false; }
  catch (err) { console.error('could not save accounts (will retry):', err.message); }                      // a crash mid-write never leaves a broken file
}
setInterval(flushAccounts, 3000);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { flushAccounts(); process.exit(0); });
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// hashing runs off the main thread so a burst of logins can't stall the matches
const hashPw = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 32, (err, k) => err ? rej(err) : res(k.toString('hex'))));
// per-address limits: 20 login attempts per 10 minutes, 3 new accounts per hour
const ipLog = new Map();
function ipAllow(ip, kind, max, windowMs) {
  const k = ip + '|' + kind, now = Date.now(), list = (ipLog.get(k) ?? []).filter(t => now - t < windowMs);
  if (list.length >= max) { ipLog.set(k, list); return false; }
  list.push(now); ipLog.set(k, list); return true;
}
setInterval(() => { const now = Date.now(); for (const [k, l] of ipLog) if (!l.some(t => now - t < 3600000)) ipLog.delete(k); }, 600000);
const takenName = name => !!accounts[userKey(name)] || DEV_NAMES.includes(userKey(name));
const userKey = u => String(u ?? '').toUpperCase().replace(/[^\w\-]/g, '').slice(0, 14);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function signIn(c, acc, token = null) {
  c.account = acc; c.dev = !!acc.dev; c.name = acc.user;
  if (!token) { token = crypto.randomBytes(24).toString('hex'); acc.tokens = [sha(token), ...(acc.tokens ?? [])].slice(0, 5); accountsDirty = true; }
  acc.seen = Date.now();
  send(c, { t: 'account', user: acc.user, dev: c.dev, token: token === 'kept' ? null : token, profile: token === 'kept' ? null : acc.profile ?? null, rev: acc.rev ?? 0 });
  c.kit = kitFor(c.rawKit ?? c.kit, c);
  if (c.room) c.room.setKit(c, c.kit);
}
function authFail(c, msg) {
  send(c, { t: 'err', msg, auth: true });
  if (++c.fails > 8) c.socket.destroy();               // no guessing passwords all night (and see ipAllow)
}
async function handleAccount(c, msg) {
  if (['login', 'register', 'redeem'].includes(msg.t)) {
    if (c.busy) return;                                 // one password check at a time per connection
    if (!ipAllow(c.ip, 'auth', 20, 600000)) return authFail(c, 'Too many attempts. Try again in a few minutes.');
    if (msg.t === 'register' && !ipAllow(c.ip, 'reg', 3, 3600000)) return authFail(c, 'Too many new accounts from here. Try again later.');
    c.busy = true;
    try { await handleAuth(c, msg); } catch (err) { console.error('auth:', err); } finally { c.busy = false; }
    return;
  }
  if (msg.t === 'auth') {
    const h = sha(String(msg.token ?? ''));
    const acc = Object.values(accounts).find(a => a.tokens?.includes(h));
    if (acc) signIn(c, acc, String(msg.token)); else send(c, { t: 'err', msg: 'Signed out: please log in again.', auth: true, expired: true });
    return;
  }
  if (!c.account) return send(c, { t: 'err', msg: 'Log in first.' });
  if (msg.t === 'save') {
    if (!(msg.profile && typeof msg.profile === 'object' && !Array.isArray(msg.profile) && JSON.stringify(msg.profile).length < 100000)) return;
    // saves carry the revision they were based on: another device saved in between, so this one must merge first
    const acc = c.account;
    if (Number(msg.rev) !== (acc.rev ?? 0)) return send(c, { t: 'conflict', profile: acc.profile ?? null, rev: acc.rev ?? 0 });
    acc.profile = msg.profile; acc.rev = (acc.rev ?? 0) + 1; accountsDirty = true;
    send(c, { t: 'saved', rev: acc.rev });
  } else if (msg.t === 'logout') {
    c.account.tokens = (c.account.tokens ?? []).filter(h => h !== sha(String(msg.token ?? '')));
    accountsDirty = true;
    c.account = null; c.dev = false; c.name = `WANDERER-${c.id}`;
    c.kit = kitFor(c.rawKit ?? c.kit, c);                            // developer powers go with the account
    if (c.room) c.room.setKit(c, c.kit);
    send(c, { t: 'account', user: null, dev: false });
  }
}
async function handleAuth(c, msg) {
  const user = userKey(msg.user), pass = String(msg.pass ?? '').slice(0, 200);
  if (msg.t === 'redeem') {
    if (!c.account) return send(c, { t: 'err', msg: 'Log in first.' });
    if (!same(msg.devkey ?? '', DEV_KEY)) return authFail(c, 'That developer key is wrong.');
    c.account.dev = true; accountsDirty = true;
    signIn(c, c.account, 'kept');
    return;
  }
  if (msg.t === 'register') {
    if (user.length < 3) return authFail(c, 'Names are 3 to 14 letters, digits, - or _.');
    if (pass.length < 6) return authFail(c, 'Passwords need at least 6 characters.');
    if (accounts[user]) return authFail(c, 'That name is taken.');
    const keyOk = msg.devkey && same(msg.devkey, DEV_KEY);
    if (DEV_NAMES.includes(user) && !keyOk) return authFail(c, 'That name is reserved.');
    if (msg.devkey && !keyOk) return authFail(c, 'That developer key is wrong.');
    const salt = crypto.randomBytes(16).toString('hex'), hash = await hashPw(pass, salt);
    if (accounts[user]) return authFail(c, 'That name is taken.');
    accounts[user] = { user, salt, hash, rev: 1, dev: !!keyOk, created: Date.now(), tokens: [], profile: msg.profile && JSON.stringify(msg.profile).length < 100000 ? msg.profile : null };
    accountsDirty = true;
    signIn(c, accounts[user]);
    return;
  }
  if (msg.t === 'login') {
    const acc = accounts[user];
    const hash = acc ? await hashPw(pass, acc.salt) : await hashPw(pass, 'no-such-account');   // same time either way
    if (!acc || !same(hash, acc.hash)) return authFail(c, 'Wrong name or password.');
    if (msg.devkey && same(msg.devkey, DEV_KEY) && !acc.dev) { acc.dev = true; accountsDirty = true; }
    signIn(c, acc);
  }
}
const MODE_NAME = { siege: 'SIEGE', duel: 'DUEL', ffa: 'ARENA', world: 'WORLD' };

// ---------------------------------------------------------------- a room: a Match with a code and a crowd
// A queued duel is one match and gone; a hosted room and every public room is persistent: it keeps going
// match after match and closes when the last person leaves (unless it is permanent).
class Room extends SIM.Match {
  constructor(mode, { name = '', isPublic = false, persistent = true, bots = true, permanent = false, host = null, map = null } = {}) {
    super(mode, { persistent, bots, dev: DEV, map });
    Object.assign(this, { code: persistent ? newCode() : '', name, isPublic, permanent, host, sendT: 0, errors: 0 });
    rooms.add(this);
  }
  info() { return { code: this.code, name: this.name, kind: this.mode, map: this.mapName, isPublic: this.isPublic, humans: this.humans(), bots: this.players.length - this.humans(), cap: this.cap, phase: this.phase }; }
  onRoster() {
    if (!this.code && !this.players.length) return;
    const roster = this.players.map(p => ({ id: p.id, name: p.name, team: p.team, bot: !!p.bot, kit: p.kit, color: p.color }));
    const room = { code: this.code, name: this.name, isPublic: this.isPublic, persistent: this.persistent, host: this.host?.id ?? 0, cap: this.cap, lan: LAN };
    for (const p of this.players) send(p, { t: 'match', mode: this.mode, map: this.mapName, you: p.id, players: roster, room, cat: this.cat });
  }
  onFinish({ team, forfeit, mvp }) {
    const stats = this.players.map(p => ({ id: p.id, name: p.name, team: p.team, kills: p.kills, deaths: p.deaths, score: p.score, dmg: Math.round(p.dmgDone ?? 0), power: p.power, bot: !!p.bot }));
    const msg = { t: 'end', team, mvp: mvp?.id ?? 0, forfeit, stats, mode: this.mode };
    // the last snapshot goes first, so everyone sees the final blow before the results
    this.broadcast(JSON.stringify({ t: 's', ...this.snapshot() }));
    for (const p of this.players) send(p, msg);
    if (!this.persistent) {
      for (const p of this.players) p.room = null;
      this.players = [];
      this.close();
    }
  }
  leave(p) {
    this.remove(p);
    p.room = null;
    if (this.host === p) this.host = this.players.find(q => !q.bot) ?? null;
    if (!this.humans() && !this.permanent) this.close();
  }
  close() { rooms.delete(this); }
  broadcast(text) { for (const p of this.players) if (!p.bot) sendRaw(p, text); }
  tick(dt) {
    if (!this.humans()) return;                      // an empty permanent room sleeps
    try {
      this.step(dt);
      // verified playtime for mastery: fighting, alive, signed in
      if (this.phase === 'fight') for (const p of this.players) if (p.account && p.alive) {
        const v = p.account.vplay ??= {}, before = SIM.masteryByMinutes((v[p.power] ?? 0) / 60);
        v[p.power] = (v[p.power] ?? 0) + dt;
        if ((this.vT = (this.vT ?? 0) + dt) > 10) { this.vT = 0; accountsDirty = true; }
        if (SIM.masteryByMinutes(v[p.power] / 60) > before && p.rawKit) { p.kit = kitFor(p.rawKit, p); this.setKit(p, p.kit); }
      }
      if ((this.sendT -= dt) <= 0) { this.sendT = SEND; this.broadcast(JSON.stringify({ t: 's', ...this.snapshot() })); }
    } catch (err) {
      // one broken room must never take the whole server down
      console.error(`room ${this.code || '(duel)'} ${this.mode}:`, err);
      const now = Date.now();
      this.errorTimes = (this.errorTimes ?? []).filter(t => now - t < 10000); this.errorTimes.push(now);
      if (this.errorTimes.length > 30) {                 // broken for good: everyone back to the lobby
        for (const p of this.players) { send(p, { t: 'err', msg: 'That match broke and was closed. Sorry.', lobby: true }); p.room = null; }
        this.players = []; this.close();
        if (this.permanent) openPublic(this.mode, true);
      }
    }
  }
}

// ---------------------------------------------------------------- lobby
function lobbyInfo() {
  const order = { world: 0, siege: 1, ffa: 2, duel: 3 };
  const list = [...rooms].filter(r => r.isPublic).sort((a, b) => order[a.mode] - order[b.mode] || b.humans() - a.humans()).slice(0, 14).map(r => r.info());
  return { t: 'lobby', build: BUILD_SLIM, online: clients.size, queue: duelQueue.length, lan: LAN, playing: [...rooms].reduce((n, r) => n + r.humans(), 0), rooms: list };
}
// Public siege and arena rooms: there is always one of each, and another opens whenever all are full.
const publicCount = { siege: 0, ffa: 0, duel: 0 };
function openPublic(mode, permanent = false) {
  return new Room(mode, { name: `PUBLIC ${MODE_NAME[mode]} ${++publicCount[mode]}`, isPublic: true, permanent });
}
function quickRoom(mode) {
  const open = [...rooms].filter(r => r.mode === mode && r.isPublic && r.persistent && !r.full()).sort((a, b) => b.humans() - a.humans());
  return open[0] ?? openPublic(mode);
}
// the open world: one public room per district, opened when the first person walks in and closed when the last leaves
function worldRoom(map) {
  const open = [...rooms].filter(r => r.mode === 'world' && r.mapName === map && !r.full()).sort((a, b) => b.humans() - a.humans());
  return open[0] ?? new Room('world', { name: SIM.MAPS[map].name, isPublic: true, map });
}
openPublic('siege', true);
openPublic('ffa', true);

function joinRoom(c, room) {
  if (!room) { send(c, { t: 'err', msg: 'No room with that code.' }); return; }
  if (c.room === room) { room.onRoster(); return; }  // already here: just resend the roster
  if (room.full()) { send(c, { t: 'err', msg: `${room.name} is full.` }); return; }
  leaveAll(c);
  if (!rooms.has(room)) { send(c, { t: 'err', msg: 'That room just closed.', lobby: true }); return; }
  c.kit = kitFor(c.rawKit ?? c.kit, c);
  c.room = room;
  room.add(c);
  room.fillBots();
}
function leaveAll(c) {
  const i = duelQueue.indexOf(c);
  if (i >= 0) duelQueue.splice(i, 1);
  if (c.room) c.room.leave(c);
}

function handle(c, msg) {
  switch (msg.t) {
    case 'hello':
      c.name = String(msg.name ?? '').toUpperCase().replace(/[^\w\- ]/g, '').trim().slice(0, 14) || `WANDERER-${c.id}`;
      if (takenName(c.name)) c.name = `WANDERER-${c.id}`;   // a guest can't pass as someone with an account (signing in fixes the name below)
      c.kit = msg.kit;
      if (msg.token) handleAccount(c, { t: 'auth', token: msg.token });
      c.kit = kitFor(msg.kit, c);
      send(c, { ...lobbyInfo(), t: 'welcome', id: c.id, name: c.name });
      break;
    case 'register': case 'login': case 'auth': case 'save': case 'redeem': case 'logout':
      handleAccount(c, msg);
      break;
    case 'queue':
      leaveAll(c);
      duelQueue.push(c);
      send(c, { t: 'queued', pos: duelQueue.length });
      while (duelQueue.length >= 2) {
        const a = duelQueue.shift(), b = duelQueue.shift();
        const room = new Room('duel', { persistent: false, bots: false });
        for (const p of [a, b]) { p.kit = kitFor(p.rawKit ?? p.kit, p); p.room = room; room.add(p); }
      }
      break;
    case 'cancel':
    case 'leave':
      leaveAll(c);
      send(c, lobbyInfo());
      break;
    case 'quick': {
      if (msg.mode === 'world') { joinRoom(c, worldRoom(SIM.MAPS[msg.map] ? msg.map : 'MARKET')); break; }
      const mode = msg.mode === 'ffa' ? 'ffa' : 'siege';
      joinRoom(c, quickRoom(mode));
      break;
    }
    case 'create': {
      const mode = ['siege', 'duel', 'ffa'].includes(msg.mode) ? msg.mode : 'siege';
      if (rooms.size >= 80) { send(c, { t: 'err', msg: 'The server is full of rooms right now. Try a public one.' }); break; }
      leaveAll(c);
      const room = new Room(mode, { name: `${c.name}'S ${MODE_NAME[mode]}`, isPublic: !!msg.isPublic, bots: msg.bots !== false, host: c, map: typeof msg.map === 'string' ? msg.map : null });
      joinRoom(c, room);
      break;
    }
    case 'join': {
      const code = String(msg.code ?? '').toUpperCase().replace(/[^A-Z]/g, '');
      joinRoom(c, [...rooms].find(r => r.code && r.code === code));
      break;
    }
    case 'in': {
      c.input = {
        mx: clamp(num(msg.mx), -1, 1), mz: clamp(num(msg.mz), -1, 1), yaw: num(msg.yaw), ay: num(msg.ay), ap: clamp(num(msg.ap), -1.5, 1.5),
        f0: !!msg.f0, f1: !!msg.f1, jump: !!msg.jump, seq: Math.max(0, Math.floor(num(msg.seq))),
      };
      const e = Math.floor(num(msg.e));
      if (e & 1) c.want0 = true; if (e & 2) c.want1 = true; if (e & 4) c.want2 = true; if (e & 8) c.want3 = true;
      if (e & 16) c.wantDash = true; if (e & 32) c.wantWeapon = true; if (e & 64) c.wantJump = true;
      break;
    }
    case 'kit':
      if (Date.now() - c.kitT < 250) break;
      c.kitT = Date.now();
      c.kit = kitFor(msg.kit, c);
      if (c.room) c.room.setKit(c, c.kit);
      break;
    case 'ping': send(c, { t: 'pong', at: msg.at }); break;
  }
}

setInterval(() => { for (const room of [...rooms]) room.tick(TICK); }, TICK * 1000);
setInterval(() => {
  const info = JSON.stringify(lobbyInfo());
  for (const c of clients) if (!c.room) sendRaw(c, info);
}, 1000);
// keepalive: a connection that stops answering pings is gone, even if TCP never said so
setInterval(() => {
  for (const c of clients) {
    if (!c.wsAlive) { c.socket.destroy(); continue; }
    c.wsAlive = false;
    if (!c.socket.destroyed) c.socket.write(frame(Buffer.alloc(0), 0x9));
  }
}, 20000);

// ---------------------------------------------------------------- http + a small websocket
function serveFile(res, file, type) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'access-control-allow-origin': '*' });   // other copies fetch updates from here
    res.end(data);
  });
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === '/index.html') return serveFile(res, path.join(HERE, 'index.html'), 'text/html; charset=utf-8');
  if (url.pathname === '/three.min.js') return serveFile(res, CLIENT_FILES['three.min.js'], 'text/javascript');
  if (url.pathname === '/build.json') {             // polled by every copy of the game, wherever it runs, to hear about updates
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    return res.end(JSON.stringify(BUILD_INFO));
  }
  if (url.pathname === '/icon.svg' || url.pathname === '/favicon.ico') return serveFile(res, path.join(HERE, 'icon.svg'), 'image/svg+xml');
  res.writeHead(404); res.end('not found');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const ip = req.socket.remoteAddress ?? '?';
  if ([...clients].filter(o => o.ip === ip).length >= 8) { socket.destroy(); return; }   // 8 connections per address
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  // NOTE: c is also the sim's player object, so socket state must never use a name the sim uses (alive!)
  const c = { id: nextId++, name: '', socket, ip: req.socket.remoteAddress ?? '?', room: null, wsAlive: true, msgs: 0, msgT: Date.now(), fails: 0, account: null, dev: false, kitT: 0, busy: false };
  clients.add(c);
  let buf = Buffer.alloc(0), parts = [];
  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > 1 << 20) { socket.destroy(); return; }
    while (buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 16 || !masked) { socket.destroy(); return; }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let data = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) { const m = buf.subarray(off, off + 4); data = Buffer.from(data); for (let i = 0; i < data.length; i++) data[i] ^= m[i & 3]; }
      buf = buf.subarray(need);
      c.wsAlive = true;
      if (op === 0x8) { socket.end(frame(Buffer.alloc(0), 0x8)); return; }
      if (op === 0x9) { socket.write(frame(data, 0xA)); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x0) {
        parts.push(data);
        if (parts.reduce((n, d) => n + d.length, 0) > 1 << 16) { socket.destroy(); return; }
        if (!fin) continue;
        const text = Buffer.concat(parts).toString('utf8');
        parts = [];
        // a client sends about 30 inputs a second; anything far past that is dropped
        const now = Date.now();
        if (now - c.msgT > 1000) { c.msgT = now; c.msgs = 0; }
        if (++c.msgs > 150) continue;
        try { handle(c, JSON.parse(text)); } catch {}
        if (socket.destroyed) return;
      }
    }
  });
  const gone = () => { if (!clients.has(c)) return; clients.delete(c); leaveAll(c); };
  socket.on('close', gone);
  socket.on('error', gone);
});

function frame(payload, op = 0x1) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | op, len]) : len < 65536 ? Buffer.from([0x80 | op, 126, len >> 8, len & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); return h; })();
  return Buffer.concat([head, payload]);
}
function sendRaw(c, text) {
  if (!c.socket || c.socket.destroyed) return;
  // a client that can't keep up gets dropped rather than piling its backlog up in memory
  if (c.socket.writableLength > 2 << 20) { c.socket.destroy(); return; }
  c.socket.write(frame(Buffer.from(text)));
}
function send(c, obj) { if (!c.bot) sendRaw(c, JSON.stringify(obj)); }

process.on('uncaughtException', err => console.error('uncaught:', err));
server.listen(PORT, '0.0.0.0', () => {
  const addrs = Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
  console.log(`Whats Left of Earth server on port ${PORT}`);
  console.log(`  this machine:  http://localhost:${PORT}`);
  if (process.env.PUBLIC_ADDR) console.log(`  players open: http://${process.env.PUBLIC_ADDR}`);
  else for (const a of addrs) console.log(`  other devices: http://${a}:${PORT}`);
  console.log(`  invite to a room: http://<address>:${PORT}/#room=CODE`);
  console.log(`  accounts: ${Object.keys(accounts).length} in ${ACC_FILE} · developer accounts: ${DEV_NAMES.join(', ')}`);
  console.log(`  build: v${BUILD_INFO.v} · ${BUILD_INFO.build || 'unstamped'}`);
  console.log(`  rules: ${SIM.POWER_NAMES.length} powers, ${SIM.MAP_NAMES.length} maps loaded from index.html${DEV ? ' · developer content ON' : ''}`);
});
