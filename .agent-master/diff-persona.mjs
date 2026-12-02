import { readFileSync } from 'node:fs';
import * as persona from '../lib/lean/persona-text.js';

const frag = readFileSync('presets/base/frag-lean.patch.yml', 'utf8');
const extract = (part, indent) => {
  const pad = ' '.repeat(indent);
  const lines = part.split('\n');
  const out = [];
  for (const l of lines) {
    if (l === '') { out.push(''); continue; }
    if (l.startsWith(pad)) { out.push(l.slice(pad.length)); continue; }
    break;
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
};

const leanIdx = frag.indexOf('- id: persona');
const leanPart = frag.slice(leanIdx, frag.indexOf('- id: agent-instructions'));
const got = extract(leanPart, 10);
const want = persona.LEAN_PERSONA_SUFFIX;

console.log('提取长度:', got.length, '| 模块长度:', want.length);
const n = Math.min(got.length, want.length);
let i = 0;
while (i < n && got[i] === want[i]) i += 1;
console.log('首个差异位置:', i);
console.log('提取上下文:', JSON.stringify(got.slice(Math.max(0, i - 60), i + 60)));
console.log('模块上下文:', JSON.stringify(want.slice(Math.max(0, i - 60), i + 60)));
