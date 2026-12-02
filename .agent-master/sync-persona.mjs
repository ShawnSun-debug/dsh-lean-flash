import { readFileSync, writeFileSync } from 'node:fs';

const path = 'presets/base/frag-lean.patch.yml';
const text = readFileSync(path, 'utf8');
const lines = text.split('\n');

const NEW = [
  'Tool-call arguments are',
  '   ~42% of this history and are re-read every turn: prefer edit over a whole-file write, never paste',
  '   back content you already have on disk, and keep subagent briefs short - they are history forever.',
];

const idx = lines.findIndex((l) => l.includes('9. Author incrementally:'));
if (idx < 0) throw new Error('未找到规则 9');
const nextIsContinuation = lines[idx + 1]?.includes('switch to the editor');
if (!nextIsContinuation) throw new Error('规则 9 的续行与预期不符');

// 保留原始缩进：续行比首行多 3 个空格
const indent = lines[idx].slice(0, lines[idx].indexOf('9. Author incrementally:'));
lines[idx] = lines[idx] + ' ' + NEW[0];
lines.splice(idx + 1, 1, indent + NEW[1], indent + NEW[2]);

writeFileSync(path, lines.join('\n'), 'utf8');
console.log('已替换规则 9，新增行数:', NEW.length - 1);
