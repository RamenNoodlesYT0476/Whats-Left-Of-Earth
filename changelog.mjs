// Writes CHANGELOG.md from the PATCHES list in index.html and the git history, and prints the
// commit message for the next update. Run by auto-sync.sh before every commit; safe to run by hand.
//   node changelog.mjs            write CHANGELOG.md, print the commit message
//   node changelog.mjs --check    only check that PATCHES reads cleanly (used by check.mjs)
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const dir = new URL('.', import.meta.url);
const html = fs.readFileSync(new URL('index.html', dir), 'utf8');
const from = html.indexOf('// PATCHES-BEGIN'), to = html.indexOf('// PATCHES-END');
if (from < 0 || to < 0) throw new Error('index.html has no PATCHES-BEGIN / PATCHES-END block');
const PATCHES = new Function(html.slice(html.indexOf('\n', from), to) + '\nreturn PATCHES;')();
for (const p of PATCHES) if (!/^\d+\.\d+\.\d+$/.test(p.v) || !p.title || !Array.isArray(p.notes) || !p.notes.length) throw new Error(`bad patch entry: ${JSON.stringify(p).slice(0, 80)}`);
const top = PATCHES[0];
if (process.argv.includes('--check')) { console.log(`patch notes ok: v${top.v}, ${PATCHES.length} entries`); process.exit(0); }

// commits from before patch numbers were used, and the versions they shipped
const LEGACY = { '74209fe': '0.1.0–0.2.1', '6164448': '0.2.1', '3a30346': '0.3.0', '6c45066': '0.3.1', '0b377da': '0.3.2', '7bd7f24': '0.4.0', '9bdeade': '0.5.0' };
const verOf = h => LEGACY[h.hash] ?? (h.subject.match(/^v(\d+\.\d+\.\d+)/)?.[1] ?? '');
const git = (...a) => { try { return execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim(); } catch { return ''; } };
// commits so far, newest first: hash, date, subject, files
const history = git('log', '--date=format:%Y-%m-%d %H:%M', '--format=@@%h|%ad|%s', '--name-only').split('@@').filter(Boolean).map(block => {
  const [head, ...files] = block.trim().split('\n');
  const [hash, date, subject] = head.split('|');
  return { hash, date, subject, files: files.filter(Boolean) };
});
// what is about to be committed (auto-sync stages everything first)
const pending = git('diff', '--cached', '--name-only').split('\n').filter(f => f && f !== 'CHANGELOG.md');
const shipped = history.some(h => h.subject.startsWith(`v${top.v}:`) || h.subject.startsWith(`v${top.v} `));
const message = !shipped ? `v${top.v}: ${top.title}` : `v${top.v} follow-up: ${pending.join(', ') || 'no file changes'}`;

const md = [
  '# Whats Left of Earth: changelog',
  '',
  'Written by `changelog.mjs`; do not edit by hand. Patch notes come from the `PATCHES` list in `index.html`',
  '(the same notes the game shows in ARCHIVE › PATCH NOTES). The update log lists every push to GitHub.',
  'How the game is built: [FRAMEWORK.md](FRAMEWORK.md).',
  '',
  '## Patch notes',
  '',
  ...PATCHES.flatMap(p => [`### v${p.v} · ${p.title} (${p.date})`, '', ...p.notes.map(n => `- ${n}`), '']),
  '## Update log',
  '',
  'Every update pushed to GitHub (and from there to the live server), newest first.',
  '',
  '| When | Version | Commit | Update | Files |',
  '|---|---|---|---|---|',
  ...(pending.length ? [`| ${(d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)(new Date())} | ${top.v} | this update | ${message} | ${pending.join(', ')} |`] : []),
  ...history.map(h => `| ${h.date} | ${verOf(h)} | \`${h.hash}\` | ${h.subject.replace(/\|/g, '/')} | ${h.files.filter(f => f !== 'CHANGELOG.md').join(', ')} |`),
  '',
].join('\n');
fs.writeFileSync(new URL('CHANGELOG.md', dir), md);
if (shipped && pending.some(f => f === 'index.html' || f === 'server.mjs')) console.error(`note: v${top.v} already shipped; add a new PATCHES entry for this change`);
console.log(message);
