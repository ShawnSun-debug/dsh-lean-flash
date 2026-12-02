import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const root = 'C:/Users/charl/.dsh/sessions';
const sessions = [];

function walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) { walk(full); continue; }
    if (!e.name.endsWith('.jsonl.zstd')) continue;
    let text;
    try { text = zstdDecompressSync(readFileSync(full)).toString('utf8'); } catch { continue; }
    const rows = [];
    for (const line of text.split('\n')) {
      if (line.trim().length === 0) continue;
      let value;
      try { value = JSON.parse(line); } catch { continue; }
      const u = value?.data?.usage ?? value?.usage;
      if (u === undefined || u === null) continue;
      if (u.inputTokens === undefined && u.cacheReadTokens === undefined) continue;
      const prompt = (u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0);
      rows.push(prompt);
    }
    if (rows.length >= 3) sessions.push({ file: full, turns: rows.length, first: rows[0], last: rows[rows.length - 1] });
  }
}

walk(root);
sessions.sort((a, b) => b.turns - a.turns);

console.log('会话数:', sessions.length);
console.log('\n=== 轮次最多的 8 个会话（first=首轮 prompt，≈静态底座；last-first≈累积历史）===');
console.log('turns  first    last     growth');
for (const s of sessions.slice(0, 8)) {
  console.log(
    String(s.turns).padStart(5),
    String(s.first).padStart(7),
    String(s.last).padStart(8),
    String(s.last - s.first).padStart(8),
    '  ' + s.file.split('sessions\\')[1]?.slice(0, 46),
  );
}

const firsts = sessions.map((s) => s.first).sort((a, b) => a - b);
const median = firsts[Math.floor(firsts.length / 2)];
console.log('\n首轮 prompt（静态底座估计）中位数:', median?.toLocaleString());
console.log('首轮 prompt 最小/最大:', firsts[0]?.toLocaleString(), '/', firsts[firsts.length - 1]?.toLocaleString());
