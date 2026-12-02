import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const root = 'C:\\Users\\charl\\.dsh\\sessions';
const all = [];
const walkDir = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const full = join(d, e.name);
    if (e.isDirectory()) walkDir(full);
    else if (e.name.endsWith('.zstd')) all.push({ f: full, m: statSync(full).mtimeMs });
  }
};
walkDir(root);
all.sort((a, b) => b.m - a.m);
const target = all[0].f;
console.log('最新会话:', all[0].f);
console.log('修改时间:', new Date(all[0].m).toISOString());

const raw = zstdDecompressSync(readFileSync(target)).toString('utf8');
const lines = raw.split('\n').filter(Boolean);
console.log('事件行数:', lines.length);

// 收集所有文本块
const texts = [];
const walk = (node, out) => {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) walk(n, out); return; }
  if (typeof node.text === 'string' && node.text.length > 0) out.push(node.text);
  if (typeof node.content === 'string') out.push(node.content);
  for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, out);
};

for (const line of lines) {
  try {
    const ev = JSON.parse(line);
    const out = [];
    walk(ev, out);
    for (const t of out) texts.push(t);
  } catch { /* 跳过非 JSON 行 */ }
}

const count = (needle) => texts.reduce((n, t) => n + (t.includes(needle) ? 1 : 0), 0);
const totalChars = texts.reduce((n, t) => n + t.length, 0);

console.log('\n--- mneme 分段出现情况（应为 0）---');
for (const k of ['[记忆库]', '[短期上下文]', '[用户设置]']) console.log(k, ':', count(k), '处');

console.log('\n--- 本仓库分段 ---');
const guides = texts.filter((t) => t.startsWith('Near-field guide'));
console.log('Near-field guide 段数:', guides.length, '| 不同文本数:', new Set(guides).size);
for (const g of [...new Set(guides)]) console.log('  长度', g.length, '|', g.slice(0, 60).replace(/\n/g, ' '));

const sdk = texts.filter((t) => t.includes('## Code Mode'));
console.log('\nCode Mode 段数:', sdk.length, '| 长度:', sdk.map((t) => t.length).join(', '));

const reminders = texts.filter((t) => t.includes('过程叙述提醒'));
console.log('\n叙述提醒段数:', reminders.length, '| 长度:', [...new Set(reminders.map((t) => t.length))].join(', '));

console.log('\n文本块总数:', texts.length, '| 总字符:', totalChars);
