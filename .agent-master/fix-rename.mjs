import { readFileSync, writeFileSync } from 'node:fs';

// 1) package.json：keywords 去 router、版本另起 0.1.0
const pkgPath = 'package.json';
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
pkg.name = 'dsh-lean-flash';
pkg.version = '0.1.0';
pkg.keywords = (pkg.keywords ?? []).map((k) => (k === 'router' ? 'flash' : k));
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
console.log('package.json → name', pkg.name, '| version', pkg.version, '| keywords', JSON.stringify(pkg.keywords));

// 2) 文档里的错误插件名与已删除的导出
const fixes = [
  ['docs/release-checklist.md', [['"lean-flash-router"', '"preset-lean-flash"']]],
  ['docs/release-checklist.en.md', [['`lean-flash-router`', '`preset-lean-flash`'], ['"lean-flash-router"', '"preset-lean-flash"']]],
  ['docs/install.md', [['`./router`', '']]],
  ['docs/install.en.md', [['`./router`', '']]],
];
for (const [file, rules] of fixes) {
  let text = readFileSync(file, 'utf8');
  const before = text;
  for (const [from, to] of rules) text = text.split(from).join(to);
  if (text !== before) {
    writeFileSync(file, text, 'utf8');
    console.log('修正', file);
  }
}
