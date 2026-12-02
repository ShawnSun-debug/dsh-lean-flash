import * as persona from '../lib/lean/persona-text.js';
import * as transport from '../lib/toolface/transport.js';
import * as rules from '../lib/toolface/rules.js';
import * as bands from '../lib/bands.js';

function walk(exports, prefix, out) {
  for (const [key, value] of Object.entries(exports)) {
    if (typeof value === 'string') {
      out.push({ name: prefix + key, chars: value.length });
    } else if (Array.isArray(value)) {
      const text = value.filter((v) => typeof v === 'string').join('\n');
      if (text.length > 0) out.push({ name: prefix + key + '[]', chars: text.length });
    } else if (value !== null && typeof value === 'object') {
      walk(value, prefix + key + '.', out);
    }
  }
}

const rows = [];
walk(persona, 'persona:', rows);
walk(transport, 'transport:', rows);
walk(rules, 'rules:', rows);
walk(bands, 'bands:', rows);

rows.sort((a, b) => b.chars - a.chars);
const total = rows.reduce((sum, row) => sum + row.chars, 0);

console.log('=== 我们自己注入的静态文本（按字符数排序）===');
for (const row of rows.slice(0, 20)) {
  console.log(String(row.chars).padStart(6), row.name);
}
console.log('\n可控静态文本合计:', total, '字符 ≈', Math.round(total / 4), 'token（按 4 字符/token 粗估）');
console.log('对比：静态底座中位数 23.4k token（约 9.4 万字符）');
console.log('占比:', ((total / (23400 * 4)) * 100).toFixed(1) + '%');
