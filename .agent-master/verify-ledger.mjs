import { readFileSync, statSync } from 'node:fs';

const p = 'C:\\Users\\charl\\.dsh\\storages\\lean-router\\token-report.json';
const st = statSync(p);
const raw = readFileSync(p, 'utf8');
const j = JSON.parse(raw);

console.log('文件大小:', st.size, 'bytes | 修改时间:', new Date(st.mtimeMs).toISOString());
console.log('距今:', Math.round((Date.now() - st.mtimeMs) / 1000), '秒');
console.log('顶层键:', Object.keys(j).join(','));
console.log('totals:', JSON.stringify(j.totals));

const sessions = j.sessions ?? {};
const ids = Object.keys(sessions);
console.log('\n=== 1) 是否只收集本 agent 的会话 ===');
console.log('会话数:', ids.length);
for (const id of ids) {
  const s = sessions[id];
  const keys = Object.keys(s).filter((k) => !['turns', 'records', 'recent'].includes(k));
  console.log(' ', id, '| 字段:', keys.slice(0, 8).join(','));
}

console.log('\n=== 2) recent（逐轮明细）===')
const recent = j.recent ?? [];
console.log('条数:', recent.length, '| 上限 200');
if (recent.length) {
  console.log('首条:', JSON.stringify(recent[0]));
  console.log('尾条:', JSON.stringify(recent[recent.length - 1]));
}

console.log('\n=== 3) byVersion ===');
console.log(JSON.stringify(j.byVersion ?? {}, null, 1).slice(0, 700));

console.log('\n=== 4) 尾部新鲜度（是否有未落盘尾巴）===');
if (recent.length) {
  const last = recent[recent.length - 1];
  const age = (Date.now() - Date.parse(last.at)) / 1000;
  console.log('最后一条记录距今:', Math.round(age), '秒（若文件刚被写过，应为个位到几十秒）');
}

console.log('\n=== 5) 会话 id 与当前会话是否为同一批 ===');
const uniq = new Set(recent.map((r) => r.session));
console.log('recent 里出现的会话 id:', [...uniq].join(', ') || '(无)');
