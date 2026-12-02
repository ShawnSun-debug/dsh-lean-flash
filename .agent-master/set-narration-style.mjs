import { readFileSync, writeFileSync } from 'node:fs';

const path = 'C:\\Users\\charl\\.dsh\\profiles\\desktop\\cordis.patch.yml';
const src = readFileSync(path, 'utf8');

// 只改 dsh-interim-narration 配置块内的 style，避免误伤其它插件
const anchor = src.indexOf('name: dsh-interim-narration');
if (anchor < 0) throw new Error('未找到 dsh-interim-narration 配置块');
const blockEnd = src.indexOf('- id:', anchor);
const block = src.slice(anchor, blockEnd < 0 ? src.length : blockEnd);
if (!/style:\s*verbose/.test(block)) throw new Error('该配置块内未找到 style: verbose，可能已改过');

writeFileSync(path + '.bak', src, 'utf8');
const next = src.slice(0, anchor) + block.replace(/style:\s*verbose/, 'style: standard') + src.slice(blockEnd < 0 ? src.length : blockEnd);
writeFileSync(path, next, 'utf8');

const check = readFileSync(path, 'utf8');
const a2 = check.indexOf('name: dsh-interim-narration');
const b2 = check.indexOf('- id:', a2);
console.log('改后配置块:');
console.log(check.slice(a2, b2).trim());
console.log('备份:', path + '.bak');
