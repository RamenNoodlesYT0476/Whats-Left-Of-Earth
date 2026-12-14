// Sanity check before anything goes live: the rules block loads, and bots can play a siege, a duel
// and an arena on every map (developer content included) without throwing. Run: node check.mjs
import fs from 'node:fs';
const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const from = html.indexOf('// SIM-BEGIN'), to = html.indexOf('// SIM-END');
if (from < 0 || to < 0) throw new Error('index.html has no SIM-BEGIN / SIM-END block');
const SIM = new Function(html.slice(from, to) + '\nreturn SIM;')();
const { Match, MAPS } = SIM;
let runs = 0;
for (const [name, map] of Object.entries(MAPS)) {
  for (const mode of map.modes) {
    for (const dev of [false, true]) {
      const m = new Match(mode, { dev, map: name });
      m.fillBots();
      for (let t = 0; t < 45; t += 1 / 60) { m.step(1 / 60); m.snapshot(); }
      runs++;
    }
  }
}
// the open world on every map: raiders roam, nobody wins, nothing throws
for (const name of Object.keys(MAPS)) {
  const m = new Match('world', { map: name });
  m.add({ id: 1, name: 'WALKER', kit: SIM.randomKit(), input: {} });
  m.fillBots();
  for (let t = 0; t < 30; t += 1 / 60) { m.step(1 / 60); m.snapshot(); }
  if (m.phase === 'over') throw new Error(`the open world on ${name} ended`);
  runs++;
}
// every story chapter: its spots stand on open ground, and a player who goes where it says can finish it
const { STORY, ROUTES, onFloor } = SIM;
for (const ch of STORY) if (!ROUTES[ch.route]) throw new Error(`story chapter ${ch.id}: no route ${ch.route}`);
for (const r of Object.keys(ROUTES)) if (!STORY.some(c => c.route === r)) throw new Error(`the ${r} route has no chapters`);
if (new Set(STORY.map(c => c.id)).size !== STORY.length) throw new Error('two story chapters share an id');
const blocked = (map, x, z) => !onFloor(map, x, z) || map.boxes.some(b => b.y0 < 1.6 && b.y1 > 0.7 && x > b.x0 - 0.3 && x < b.x1 + 0.3 && z > b.z0 - 0.3 && z < b.z1 + 0.3);
STORY.forEach((ch, i) => {
  const map = MAPS[ch.map];
  if (!map) throw new Error(`story chapter ${ch.id}: no map ${ch.map}`);
  const spots = [['start', ch.start], ...ch.stages.flatMap((st, k) => [...(st.kind === 'reach' ? [[`stage ${k} spot`, st.at]] : []), ...(st.from ?? []).map(f => [`stage ${k} foes`, f])])];
  for (const [what, [x, z]] of spots) if (blocked(map, x, z)) throw new Error(`story chapter ${ch.id}: ${what} (${x}, ${z}) is inside something or off the floor on ${ch.map}`);
  for (const st of ch.stages) for (const n of [...(st.foes ?? []), ...(st.boss ? [st.boss.power] : [])]) if (!SIM.POWERS[n]) throw new Error(`story chapter ${ch.id}: no power ${n}`);
  const m = new Match('story', { chapter: i });
  const me = { id: 1, name: 'HERO', kit: SIM.randomKit(), input: {} };
  m.add(me);
  let t = 0;
  for (; t < 600 && m.phase !== 'over'; t += 1 / 60) {
    const st = m.stage;
    if (st?.at && me.alive) { me.x = st.at[0]; me.z = st.at[1]; me.y = 0; }
    if (st && (st.kind === 'clear' || st.kind === 'boss') && t % 3 < 1 / 60) for (const f of m.players) if (f.team === 'B' && f.alive) { m.ko(f, me, null); break; }
    m.step(1 / 60); m.snapshot();
  }
  if (m.phase !== 'over' || m.winner !== 'A') throw new Error(`story chapter ${ch.id} could not be finished (stuck on stage ${m.si})`);
  runs++;
});
console.log(`check ok: ${SIM.POWER_NAMES.length} powers, ${runs} bot matches across ${Object.keys(MAPS).length} maps, ${STORY.length} story chapters`);

// the patch notes (PATCHES in index.html) must read cleanly: changelog.mjs and the game both use them
import { execFileSync } from 'node:child_process';
process.stdout.write(execFileSync(process.execPath, [new URL('./changelog.mjs', import.meta.url).pathname, '--check'], { encoding: 'utf8' }));
