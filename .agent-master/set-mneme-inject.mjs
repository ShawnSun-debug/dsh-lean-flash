import { readFileSync, writeFileSync } from 'node:fs';

const path = 'C:\\Users\\charl\\.dsh\\profiles\\desktop\\cordis.patch.yml';
const src = readFileSync(path, 'utf8');
const lines = src.split('\n');

const idx = lines.findIndex((l) => l.includes('dsh-mneme'));
if (idx < 0) throw new Error('未找到 dsh-mneme');

// 打印上下文，便于确认结构
const head = Math.max(0, idx - 3);
const tail = Math.min(lines.length, idx + 28);
console.log('--- dsh-mneme 上下文 ---');
for (let k = head; k < tail; k += 1) console.log(String(k).padStart(4) + '| ' + lines[k]);

const hasAuto = lines.slice(idx, tail).some((l) => /^\s*autoInject:/.test(l));
if (hasAuto) {
  const rel = lines.slice(idx, tail).findIndex((l) => /^\s*autoInject:/.test(l));
  const abs = idx + rel;
  const indent = lines[abs].slice(0, lines[abs].search(/\S/));
  lines[abs] = indent + 'autoInject: false';
  writeFileSync(path + '.bak2', src, 'utf8');
  writeFileSync(path, lines.join('\n'), 'utf8');
  console.log('\n已把现有 autoInject 改为 false（行 ' + abs + '），备份 .bak2');
} else {
  // 没有该键：插到 dsh-mneme 块内第一个 config 行之后
  const rel = lines.slice(idx, tail).findIndex((l) => /^\s*config:/.test(l));
  if (rel < 0) throw new Error('既无 autoInject 也无 config 行，请人工确认结构');
  const abs = idx + rel;
  const indent = lines[abs].slice(0, lines[abs].search(/\S/)) + '  ';
  lines.splice(abs + 1, 0, indent + 'autoInject: false');
  writeFileSync(path + '.bak2', src, 'utf8');
  writeFileSync(path, lines.join('\n'), 'utf8');
  console.log('\n已在 config 首行插入 autoInject: false（行 ' + (abs + 1) + '），备份 .bak2');
}
