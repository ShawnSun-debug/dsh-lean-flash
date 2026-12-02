import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (data) => ({ __js: data }) });
const schema = yaml.DEFAULT_SCHEMA.extend([jsType]);

const doc = yaml.load(readFileSync('cordis.patch.yml', 'utf8'), { schema });
if (!Array.isArray(doc)) throw new Error('top level is not an array');
console.log('top-level operations:', doc.length);

/** Flatten every operation into the rows it contributes, preserving order. */
const rows = [];
doc.forEach((op, index) => {
  if (Array.isArray(op?.insert)) {
    for (const row of op.insert) rows.push({ index, row });
  } else if (op && typeof op.id === 'string') {
    rows.push({ index, row: op });
  }
});

for (const presetId of ['preset-lean-router', 'preset-lean-router-balance']) {
  const defs = rows.filter((r) => r.row.id === presetId);
  console.log('\n' + presetId + ': definitions=' + defs.length,
    '| op indexes=' + defs.map((d) => d.index).join(','));
  const last = defs[defs.length - 1];
  if (!last) { console.log('  MISSING'); continue; }
  const plugins = last.row.config?.plugins ?? [];
  const ids = plugins.map((p) => p.id);
  console.log('  effective op index:', last.index, '| plugins:', ids.length);
  console.log('  has toolface:', ids.includes('toolface'));
  console.log('  has lean-usage-ledger:', ids.includes('lean-usage-ledger'));
  if (!ids.includes('lean-usage-ledger')) console.log('  plugin ids:', ids.join(', '));
}
