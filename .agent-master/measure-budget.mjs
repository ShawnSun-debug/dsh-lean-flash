import { budgetToolOutput } from '../lib/lean/history-budget.js';

// 生产形状样本：2000 行互不相同的普通文本（slim 折不动），模拟一次大文件读取。
const lines = [];
for (let i = 0; i < 2000; i += 1) {
  lines.push('line ' + String(i).padStart(4, '0') + ' | ' + 'x'.repeat(47) + ' end');
}
const sample = lines.join('\n');

const started = process.hrtime.bigint();
const out = budgetToolOutput(sample);
const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;

console.log('before:', sample.length);
console.log('after :', out.length);
console.log('ratio :', ((1 - out.length / sample.length) * 100).toFixed(2) + '%');
console.log('shorter:', out.length < sample.length);
console.log('idempotent:', budgetToolOutput(out) === out);
console.log('head intact:', out.startsWith(sample.slice(0, 1000)));
console.log('tail intact:', out.endsWith(sample.slice(-400)));
console.log('elapsed ms:', elapsedMs.toFixed(2));

const marker = out.split('\n').find((l) => l.includes('elided'));
console.log('marker:', marker);
