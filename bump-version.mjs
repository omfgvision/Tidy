// Raises Tidy's build number everywhere it is stored in the site files.
// Run from inside the project folder:  node bump-version.mjs
// Or set a number yourself:            node bump-version.mjs 1.1.0
import {readFileSync, writeFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';

const old = readFileSync('VERSION', 'utf8').trim();
const parts = old.split('.').map(Number);
if (parts.length !== 3 || parts.some(Number.isNaN)) throw new Error(`VERSION is not x.y.z: ${old}`);
const next = process.argv[2] || `${parts[0]}.${parts[1]}.${parts[2] + 1}`;

const skip = new Set(['node_modules', 'vendor', 'tests', 'DEV-NOTES', '.git']);
function walk(dir){
  return readdirSync(dir).flatMap(name => {
    if (skip.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const esc = text => text.replace(/\./g, '\\.');
let changed = 0;
for (const file of walk('.')) {
  if (!/\.(html|js)$/.test(file) || file.endsWith('bump-version.mjs')) continue;
  const before = readFileSync(file, 'utf8');
  const after = before
    .replace(new RegExp(`\\?v=${esc(old)}`, 'g'), `?v=${next}`)
    .replace(`This is Tidy build ${old}.`, `This is Tidy build ${next}.`);
  if (after !== before) { writeFileSync(file, after); changed++; console.log('updated', file); }
}
writeFileSync('VERSION', next + '\n');
console.log(`\nBuild ${old} -> ${next} (${changed} files).`);
console.log(`Still to do by hand:`);
console.log(`  1. Rename the folder to Tidy-${next} and zip it as Tidy-${next.replace(/\./g, '_')}.zip`);
console.log(`  2. Add the new entry to patch-notes/index.html`);
console.log(`  3. Replace the build write-up in updates/index.html`);

