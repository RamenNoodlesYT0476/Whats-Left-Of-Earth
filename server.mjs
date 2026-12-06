#!/usr/bin/env node
// Whats Left of Earth online server: serves the game to every device on the network and runs
// the duel queue and the free-for-all arena. No dependencies, just Node.
//
//   node ~/Games/vibes/ashfall/server.mjs            (port 8420)
//   PORT=9000 node ~/Games/vibes/ashfall/server.mjs
//
// Other devices open http://<this machine's address>:8420 in a browser.
// The server owns the fight: clients send their keys, the server moves everyone,
// resolves every spell and sends the result back 30 times a second.
//
// WHERE THE RULES LIVE: in index.html, between // SIM-BEGIN and // SIM-END (powers, matchups, status
// effects, bots, duel and arena flow). This server loads that block at start and runs it, so there is
// no second copy to keep in step: edit index.html, restart the server. This file is only rooms, the
// duel queue, the lobby and the network. DEV=1 (or --dev) allows the developer powers online.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Hosting panels (Pterodactyl and the like) hand the server its port as SERVER_PORT.
const PORT = Number(process.env.PORT ?? process.env.SERVER_PORT ?? 8420);
const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- the rules, read out of index.html
// The block between // SIM-BEGIN and // SIM-END in index.html is the whole game's rules: every power,
// matchup, status effect, the bots and the duel/arena flow. The server runs that exact code, so a rule
// changed there changes online play too after a server restart. Nothing here needs editing for that.
const DEV = process.env.DEV === '1' || process.argv.includes('--dev');
function loadSim() {
  const html = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
  const from = html.indexOf('// SIM-BEGIN'), to = html.indexOf('// SIM-END');
  if (from < 0 || to < 0) throw new Error('index.html has no SIM-BEGIN / SIM-END block');
  return new Function(html.slice(from, to) + '\nreturn SIM;')();
}
const SIM = loadSim();
const TICK = 1 / 60;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let nextId = 1;
const clients = new Set();
const duelQueue = [];
const rooms = new Set();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
// The address players use. On a host, set PUBLIC_ADDR (like play.example.com:25565) so invite links work.
const LAN = process.env.PUBLIC_ADDR ? [process.env.PUBLIC_ADDR] : Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => `${a.address}:${PORT}`);
function newCode() {
  for (;;) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (![...rooms].some(r => r.code === code)) return code;
  }
}
const kitFor = kit => SIM.cleanKit(kit, DEV);

// ---------------------------------------------------------------- a room: an Arena with a code and a crowd
// A queued duel is one match and gone; a hosted room (and every arena) is persistent: it has a code,
// keeps going match after match, and closes when the last person leaves (unless it is permanent).
class Room extends SIM.Arena {
  constructor(kind, { name = '', isPublic = false, persistent = kind === 'ffa', bots = true, permanent = false, host = null } = {}) {
    super(kind, { persistent, bots, dev: DEV });
    Object.assign(this, { code: persistent ? newCode() : '', name, isPublic, permanent, host, sendT: 0 });
    rooms.add(this);
  }
  info() { return { code: this.code, name: this.name, kind: this.kind, isPublic: this.isPublic, humans: this.humans(), bots: this.players.length - this.humans(), cap: this.cap, phase: this.phase }; }
  onRoster() {
    const roster = this.players.map(p => ({ id: p.id, name: p.name, color: p.color, bot: !!p.bot, kit: p.kit }));
    const room = { code: this.code, name: this.name, isPublic: this.isPublic, persistent: this.persistent, host: this.host?.id ?? 0, cap: this.cap, lan: LAN };
    for (const p of this.players) send(p, { t: 'match', kind: this.kind, you: p.id, players: roster, room });
  }
  onFinish(w, l, forfeit) {
    for (const p of [w, l]) send(p, { t: 'end', won: p === w, forfeit, score: [w.wins, l.wins], winner: w.name, loser: l.name });
    for (const p of this.players) p.room = null;
    this.players = [];
    this.close();
  }
  leave(p) {
    this.remove(p);
    p.room = null;
    if (this.host === p) this.host = this.players.find(q => !q.bot) ?? null;
    if (!this.humans() && !this.permanent) this.close();
  }
  close() { rooms.delete(this); }
  tick(dt) {
    if (!this.humans()) return;                      // an empty permanent arena sleeps
    this.step(dt);
    if ((this.sendT -= dt) <= 0) {
      this.sendT = 1 / 30;
      const msg = JSON.stringify({ t: 's', ...this.snapshot() });
      for (const p of this.players) if (!p.bot) sendRaw(p, msg);
    }
  }
}

// ---------------------------------------------------------------- lobby
function lobbyInfo() {
  const list = [...rooms].filter(r => r.isPublic).sort((a, b) => (b.kind === 'ffa') - (a.kind === 'ffa') || b.humans() - a.humans()).slice(0, 12).map(r => r.info());
  return {
    t: 'lobby', online: clients.size, queue: duelQueue.length, lan: LAN,
    duels: [...rooms].filter(r => r.kind === 'duel').length,
    playing: [...rooms].reduce((n, r) => n + r.humans(), 0),
    rooms: list,
  };
}

// Public arenas: there is always one, and another opens whenever every one of them is full.
let arenaCount = 0;
function openArena(permanent = false) {
  return new Room('ffa', { name: `PUBLIC ARENA ${++arenaCount}`, isPublic: true, permanent });
}
function quickArena() {
  const open = [...rooms].filter(r => r.kind === 'ffa' && r.isPublic && !r.full()).sort((a, b) => b.humans() - a.humans());
  return open[0] ?? openArena();
}
openArena(true);

function joinRoom(c, room) {
  if (!room) { send(c, { t: 'err', msg: 'No room with that code.' }); return; }
  if (room.full()) { send(c, { t: 'err', msg: `${room.name} is full.` }); return; }
  leaveAll(c);
  c.kit = kitFor(c.kit);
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
      c.name = String(msg.name ?? '').replace(/[^\w\- ]/g, '').trim().slice(0, 14).toUpperCase() || `MAGE-${c.id}`;
      c.kit = kitFor(msg.kit);
      send(c, { ...lobbyInfo(), t: 'welcome', id: c.id, name: c.name });
      break;
    case 'queue':
      leaveAll(c);
      duelQueue.push(c);
      send(c, { t: 'queued', pos: duelQueue.length });
      while (duelQueue.length >= 2) {
        const a = duelQueue.shift(), b = duelQueue.shift();
        const room = new Room('duel');
        for (const p of [a, b]) { p.kit = kitFor(p.kit); p.room = room; room.add(p); }
        room.newRound();
      }
      break;
    case 'cancel':
    case 'leave':
      leaveAll(c);
      send(c, lobbyInfo());
      break;
    case 'ffa':
      joinRoom(c, quickArena());
      break;
    case 'create': {
      const kind = msg.kind === 'duel' ? 'duel' : 'ffa';
      leaveAll(c);
      const room = new Room(kind, { name: `${c.name || 'MAGE'}'S ${kind === 'duel' ? 'DUEL' : 'ARENA'}`, isPublic: !!msg.isPublic, persistent: true, bots: msg.bots !== false, host: c });
      joinRoom(c, room);
      break;
    }
    case 'join': {
      const code = String(msg.code ?? '').toUpperCase().replace(/[^A-Z]/g, '');
      joinRoom(c, [...rooms].find(r => r.code && r.code === code));
      break;
    }
    case 'in':
      c.input = { mx: clamp(Number(msg.mx) || 0, -1, 1), mz: clamp(Number(msg.mz) || 0, -1, 1), cast: !!msg.cast, tg: Number(msg.tg) || 0 };
      break;
    case 'kit':
      c.kit = kitFor(msg.kit);
      if (c.room) c.room.setKit(c, c.kit);
      break;
    case 'dash': c.wantDash = true; break;
    case 'weapon': c.wantWeapon = true; break;
    case 'swap': c.wantSwap = true; break;
    case 'ping': send(c, { t: 'pong', at: msg.at }); break;
  }
}

setInterval(() => {
  for (const room of [...rooms]) room.tick(TICK);
}, TICK * 1000);
setInterval(() => {
  const info = JSON.stringify(lobbyInfo());
  for (const c of clients) if (!c.room) sendRaw(c, info);
}, 1000);

// ---------------------------------------------------------------- http + a small websocket
function serveFile(res, file, type) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === '/index.html') return serveFile(res, path.join(HERE, 'index.html'), 'text/html; charset=utf-8');
  if (url.pathname === '/three.min.js') return serveFile(res, fs.existsSync(path.join(HERE, 'three.min.js')) ? path.join(HERE, 'three.min.js') : path.join(HERE, '..', 'three.min.js'), 'text/javascript');
  if (url.pathname === '/icon.svg' || url.pathname === '/favicon.ico') return serveFile(res, path.join(HERE, 'icon.svg'), 'image/svg+xml');
  res.writeHead(404); res.end('not found');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  const c = { id: nextId++, name: '', socket, room: null };
  clients.add(c);
  let buf = Buffer.alloc(0), parts = [];
  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) { socket.destroy(); return; }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let data = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) { const m = buf.subarray(off, off + 4); data = Buffer.from(data); for (let i = 0; i < data.length; i++) data[i] ^= m[i & 3]; }
      buf = buf.subarray(need);
      if (op === 0x8) { socket.end(frame(Buffer.alloc(0), 0x8)); return; }
      if (op === 0x9) { socket.write(frame(data, 0xA)); continue; }
      if (op === 0x1 || op === 0x0) {
        parts.push(data);
        if (!fin) continue;
        const text = Buffer.concat(parts).toString('utf8');
        parts = [];
        try { handle(c, JSON.parse(text)); } catch {}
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
function sendRaw(c, text) { if (c.socket && !c.socket.destroyed) c.socket.write(frame(Buffer.from(text))); }
function send(c, obj) { if (!c.bot) sendRaw(c, JSON.stringify(obj)); }

server.listen(PORT, '0.0.0.0', () => {
  const addrs = Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
  console.log(`Whats Left of Earth server on port ${PORT}`);
  console.log(`  this machine:  http://localhost:${PORT}  (or Game Vibes → Whats Left of Earth → 3 Online)`);
  if (process.env.PUBLIC_ADDR) console.log(`  players open: http://${process.env.PUBLIC_ADDR}`);
  else for (const a of addrs) console.log(`  other devices: http://${a}:${PORT}`);
  console.log(`  invite to a room: http://<address>:${PORT}/#room=CODE`);
  console.log(`  rules: ${Object.keys(SIM.POWERS).length} powers loaded from index.html${DEV ? ' · developer content ON' : ''}`);
});
