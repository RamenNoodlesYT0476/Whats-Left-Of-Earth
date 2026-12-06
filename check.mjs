// Sanity check before anything goes live: the rules block loads, and bots can fight a duel and an
// arena (developer content included) without throwing. Run: node check.mjs
import fs from 'node:fs';
const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const from = html.indexOf('// SIM-BEGIN'), to = html.indexOf('// SIM-END');
if (from < 0 || to < 0) throw new Error('index.html has no SIM-BEGIN / SIM-END block');
const SIM = new Function(html.slice(from, to) + '\nreturn SIM;')();
const { Arena, randomKit } = SIM;
for (const dev of [false, true]) {
  const d = new Arena('duel', { dev });
  d.add({ id: 1, name: 'A', bot: true, skill: 0.8, kit: randomKit(Math.random) });
  d.add({ id: 2, name: 'B', bot: true, skill: 0.8, kit: randomKit(Math.random) });
  d.newRound();
  for (let t = 0; t < 40; t += 1 / 60) { d.step(1 / 60); d.snapshot(); }
  const f = new Arena('ffa', { dev });
  for (let i = 0; i < 6; i++) f.add({ id: i + 1, name: 'B' + i, bot: true, kit: randomKit(Math.random) });
  for (let t = 0; t < 40; t += 1 / 60) { f.step(1 / 60); f.snapshot(); }
}
console.log(`check ok: ${Object.keys(SIM.POWERS).length} powers, duel and arena ran`);
