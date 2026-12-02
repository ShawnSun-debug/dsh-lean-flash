import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = 'C:/Users/charl/.dsh/profiles/desktop/node_modules';
const findings = [];
let scanned = 0;

function check(file) {
  let buf;
  try { buf = readFileSync(file); } catch { return; }
  if (buf.length > 4 * 1024 * 1024) return;
  scanned += 1;
  const text = buf.toString('utf8');
  // invisible / suspicious characters
  const invisible = [];
  for (const [label, re] of [['U+FEFF', /\uFEFF/g], ['U+200B', /\u200B/g], ['U+200C', /\u200C/g], ['U+200D', /\u200D/g], ['U+0000', /\u0000/g]]) {
    const n = (text.match(re) || []).length;
    if (n > 0) invisible.push(label + 'x' + n);
  }
  let type = 'ok';
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    type = typeof parsed;
    if (type !== 'object' || parsed === null) findings.push({ file, why: 'parsed type=' + type });
  } catch (error) {
    findings.push({ file, why: 'parse failed: ' + String(error.message).slice(0, 90) });
  }
  if (invisible.length > 0) findings.push({ file, why: 'invisible: ' + invisible.join(' ') });
}

function walk(dir, depth) {
  if (depth > 2) return;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, depth + 1);
      continue;
    }
    if (entry.name === 'package.json') check(full);
  }
}

walk(root, 0);
console.log('scanned package.json:', scanned, '| findings:', findings.length);
for (const row of findings.slice(0, 15)) console.log(' -', row.file.replace(root, ''), '::', row.why);
