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
console.log(`check ok: ${SIM.POWER_NAMES.length} powers, ${runs} bot matches across ${Object.keys(MAPS).length} maps`);

// the patch notes (PATCHES in index.html) must read cleanly: changelog.mjs and the game both use them
import { execFileSync } from 'node:child_process';
process.stdout.write(execFileSync(process.execPath, [new URL('./changelog.mjs', import.meta.url).pathname, '--check'], { encoding: 'utf8' }));
