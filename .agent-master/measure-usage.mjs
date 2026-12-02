import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const roots = ['C:/Users/charl/.dsh/sessions'];
const records = [];

function walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) { walk(full); continue; }
    if (!e.name.endsWith('.jsonl.zstd')) continue;
    let buf;
    try { buf = readFileSync(full); } catch { continue; }
    let text;
    try { text = zstdDecompressSync(buf).toString('utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (line.trim().length === 0) continue;
      let value;
      try { value = JSON.parse(line); } catch { continue; }
      const usage = value?.data?.usage ?? value?.usage;
      if (usage === undefined || usage === null) continue;
      if (usage.inputTokens === undefined && usage.cacheReadTokens === undefined) continue;
      records.push({ file: full, usage });
    }
  }
}

for (const r of roots) walk(r);
console.log('usage records:', records.length);

const sum = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 };
for (const r of records) {
  const u = r.usage;
  sum.input += u.inputTokens ?? 0;
  sum.cacheRead += u.cacheReadTokens ?? 0;
  sum.cacheWrite += u.cacheWriteTokens ?? 0;
  sum.output += u.outputTokens ?? 0;
  sum.reasoning += u.reasoningTokens ?? 0;
}
const prompt = sum.input + sum.cacheRead + sum.cacheWrite;
const n = records.length || 1;

console.log('\n=== 累计 ===');
console.log('prompt 合计      :', prompt.toLocaleString());
console.log('  fresh input    :', sum.input.toLocaleString(), '(' + ((sum.input / prompt) * 100).toFixed(1) + '%)');
console.log('  cacheRead      :', sum.cacheRead.toLocaleString(), '(' + ((sum.cacheRead / prompt) * 100).toFixed(1) + '%)');
console.log('  cacheWrite     :', sum.cacheWrite.toLocaleString(), '(' + ((sum.cacheWrite / prompt) * 100).toFixed(1) + '%)');
console.log('output 合计      :', sum.output.toLocaleString());
console.log('reasoning 合计   :', sum.reasoning.toLocaleString());
console.log('总 token         :', (prompt + sum.output).toLocaleString());

console.log('\n=== 每轮均值（' + n + ' 轮）===');
console.log('prompt/轮        :', Math.round(prompt / n).toLocaleString());
console.log('  fresh/轮       :', Math.round(sum.input / n).toLocaleString());
console.log('  cacheRead/轮   :', Math.round(sum.cacheRead / n).toLocaleString());
console.log('output/轮        :', Math.round(sum.output / n).toLocaleString());
console.log('cache 命中率     :', ((sum.cacheRead / prompt) * 100).toFixed(1) + '%');
