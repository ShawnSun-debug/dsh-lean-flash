import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const path = 'C:\\Users\\charl\\.dsh\\profiles\\desktop\\cordis.patch.yml';
const src = readFileSync(path, 'utf8');
const bak = path + '.bak3';
copyFileSync(path, bak);

if (/\bid:\s*dsh-mneme\b/.test(src)) {
  throw new Error('已存在 id: dsh-mneme 条目，请改用修改而非追加');
}

const entry = [
  '',
  '# 关闭 mneme 的自动注入：会话快照里 [记忆库]/[短期上下文]/[用户设置] 每轮变化，',
  '# 会连带触发宿主整份快照重发（实测 49 次转移里 21 次由它造成）。记忆库本身不受影响。',
  '- id: dsh-mneme',
  '  name: "@modusensus/dsh-mneme"',
  '  config:',
  '    autoInject: false',
  '',
].join('\n');

const next = src.replace(/\s*$/, '\n') + entry;
writeFileSync(path, next, 'utf8');

// 用 profile 自带的 js-yaml 校验整份文件仍可解析
const req = createRequire('C:\\Users\\charl\\.dsh\\profiles\\desktop\\node_modules\\');
let parsed;
try {
  const yaml = req('js-yaml');
  parsed = yaml.load(next);
} catch (e) {
  writeFileSync(path, src, 'utf8');
  throw new Error('YAML 校验失败，已回滚: ' + e.message);
}
const isArray = Array.isArray(parsed);
const found = isArray ? parsed.filter((e) => e && e.id === 'dsh-mneme') : [];
console.log('YAML 解析 OK，条目数:', isArray ? parsed.length : '非数组');
console.log('dsh-mneme 条目:', JSON.stringify(found));
console.log('备份:', bak);
