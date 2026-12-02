import { readFileSync, writeFileSync } from 'node:fs';

const path = 'presets/base/frag-lean.patch.yml';
const lines = readFileSync(path, 'utf8').split('\n');
const idx = lines.findIndex((l) => l.includes('9. Author incrementally:'));
if (idx < 0) throw new Error('找不到规则 9');

let fixed = 0;
for (let k = idx + 1; k < idx + 4; k += 1) {
  const line = lines[k];
  if (!line.startsWith('      ')) throw new Error('续行 ' + k + ' 缩进与预期不符: ' + JSON.stringify(line.slice(0, 20)));
  lines[k] = line.slice(3);
  fixed += 1;
}
writeFileSync(path, lines.join('\n'), 'utf8');
console.log('已修正续行缩进:', fixed, '行');
