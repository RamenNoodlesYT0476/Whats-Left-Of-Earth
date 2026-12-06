// Stamps index.html with a build id: the first 10 hex digits of a sha256 of the file with the stamp blanked out.
// Run by auto-sync.sh before every commit. The same content always gets the same id, so stamping twice changes
// nothing (no save loop). Every copy of the game compares its BUILD to the server's to know when to offer an update.
import fs from 'node:fs';
import crypto from 'node:crypto';
const file = new URL('./index.html', import.meta.url);
const html = fs.readFileSync(file, 'utf8');
const LINE = /const BUILD = '[\w-]*';/;
if (!LINE.test(html)) { console.error('index.html has no `const BUILD = \'...\';` line'); process.exit(1); }
const blank = html.replace(LINE, "const BUILD = '';");
const id = crypto.createHash('sha256').update(blank).digest('hex').slice(0, 10);
const stamped = blank.replace("const BUILD = '';", `const BUILD = '${id}';`);
if (stamped !== html) { fs.writeFileSync(file, stamped); console.log(`stamped build ${id}`); }
else console.log(`build ${id} (already stamped)`);
