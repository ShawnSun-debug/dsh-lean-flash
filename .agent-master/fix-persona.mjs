import { readFileSync, writeFileSync } from 'node:fs';

// 从模块里取出规则 9 的确切四行（去掉 JS 的单引号与缩进），再写回 YAML 分片。
const moduleText = readFileSync('lib/lean/persona-text.js', 'utf8');
const moduleLines = moduleText.split('\n');
const start = moduleLines.findIndex((l) => l.includes("9. Author incrementally:"));
if (start < 0) throw new Error('模块里找不到规则 9');
const block = [];
for (let i = start; i < start + 4; i += 1) {
  const raw = moduleLines[i].trim();
  if (!raw.startsWith("'")) throw new Error('规则 9 第 ' + (i - start + 1) + ' 行不是字符串字面量');
  block.push(raw.slice(1, raw.lastIndexOf("'")));
}
if (!block[3].endsWith('history forever.')) throw new Error('规则 9 末行与预期不符：' + block[3].slice(-40));

const path = 'presets/base/frag-lean.patch.yml';
const lines = readFileSync(path, 'utf8').split('\n');
const idx = lines.findIndex((l) => l.includes('9. Author incrementally:'));
if (idx < 0) throw new Error('分片里找不到规则 9');
const indent = lines[idx].slice(0, lines[idx].indexOf('9. Author incrementally:'));
const contIndent = indent + '   ';

// 找到现有块的结尾：从 idx 起，包含 'history forever.' 的那一行
let end = idx;
while (end < lines.length && !lines[end].includes('history forever.')) {
  if (lines[end].includes('switch to the editor') && !lines[end + 1]?.includes('~42%')) break;
  end += 1;
  if (end - idx > 6) throw new Error('规则 9 块长度异常，停止');
}
if (!lines[end].includes('history forever.')) throw new Error('未找到规则 9 块结尾');

lines.splice(idx, end - idx + 1, indent + block[0], contIndent + block[1], contIndent + block[2], contIndent + block[3]);
writeFileSync(path, lines.join('\n'), 'utf8');
console.log('已按模块原文重写分片规则 9，共', block.length, '行');
