import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { SLIM_DESCRIPTIONS } from '../lib/toolface/desc-slim.js';

const file = process.argv[2];
const text = zstdDecompressSync(readFileSync(file)).toString('utf8');
let last;
for (const line of text.split('\n')) {
  if (line.trim().length === 0) continue;
  let value;
  try { value = JSON.parse(line); } catch { continue; }
  if (value.type === 'request/header') last = value;
}
const tools = last?.data?.header?.tools ?? [];
console.log('工具数:', tools.length);

for (const name of ['pwsh', 'subagent', 'ask_user_question']) {
  const tool = tools.find((t) => (t.function?.name ?? t.name) === name);
  if (!tool) { console.log(name, '-> 不在请求里'); continue; }
  const desc = tool.function?.description ?? tool.description ?? '';
  const slim = SLIM_DESCRIPTIONS[name];
  console.log('\n' + name + ': 请求内 description =', desc.length, '字符 | 压缩表 =', slim?.length, '字符 | 一致:', slim !== undefined && desc.trim() === slim.trim());
  console.log('  请求内前 90 字:', desc.slice(0, 90).replace(/\s+/g, ' '));
  console.log('  压缩表前 90 字:', slim ? slim.slice(0, 90).replace(/\s+/g, ' ') : '(无)');
}
