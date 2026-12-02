import { readFileSync } from 'node:fs';

const p = 'C:\\Users\\charl\\.dsh\\storages\\lean-router\\token-report.json';
const j = JSON.parse(readFileSync(p, 'utf8'));
console.log('updatedAt:', j.updatedAt);
console.log('totals:', JSON.stringify(j.totals).slice(0, 300));

const sessions = j.sessions ?? {};
const ids = Object.keys(sessions);
console.log('会话数:', ids.length);

for (const id of ids.slice(-2)) {
  const s = sessions[id];
  const keys = Object.keys(s).filter((k) => k !== 'turns' && k !== 'records');
  console.log('\n== 会话', id.slice(0, 20), '==');
  console.log('字段:', keys.join(','));
  const turns = s.turns ?? s.records ?? [];
  console.log('轮数:', turns.length);
  const last = turns.slice(-8);
  for (const t of last) {
    const pick = {};
    for (const k of ['turn', 'prompt', 'promptTokens', 'cacheRead', 'cached', 'fresh', 'input', 'output']) {
      if (t[k] !== undefined) pick[k] = t[k];
    }
    console.log(JSON.stringify(pick));
  }
  if (turns.length === 0) console.log('样本:', JSON.stringify(s).slice(0, 400));
}
