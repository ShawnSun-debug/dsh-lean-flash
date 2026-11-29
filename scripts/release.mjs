#!/usr/bin/env node
// 发布一条命令：node scripts/release.mjs <version> [--dry-run]
//
// 只做机械步骤：校验 -> 测试 -> 改版本号 -> 提交 -> 官方向发布 -> 等可见 -> 临时目录安装验证。
// changelog 正文必须人工先写（脚本只校验两个语言文件里已有 `## <version>` 标题）。
//
// 本机陷阱（见 docs/agents/release.md）：默认 registry 是 npmmirror，发布一律显式
// --registry https://registry.npmjs.org；npm 的 notice 走 stderr，别据此判失败。

import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REGISTRY = 'https://registry.npmjs.org';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const VISIBILITY_TIMEOUT_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 10 * 1000;

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const version = argv.find((arg) => !arg.startsWith('--'));

function fail(message) {
  console.error('[release] ' + message);
  process.exit(1);
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

function npm(args, options = {}) {
  // Windows 上 Node 不能直接 spawn .cmd（EINVAL），必须经 shell 执行。
  // 这里用 execSync 的字符串形式而不是 execFileSync + shell:true：后者会触发 DEP0190
  // 警告写到 stderr，PowerShell 会把 stderr 当错误，让发布看起来失败。
  // 传入的参数都不含空格，所以拼接是安全的。
  // npm 的 notice/progress 走 stderr，stdout 才是结果；统一只看退出码与 stdout。
  return execSync([NPM, ...args].join(' '), {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function compareVersions(left, right) {
  const parse = (value) => value.split('-')[0].split('.').map(Number);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) - (b[index] ?? 0);
  }
  return 0;
}

if (!version) fail('用法：node scripts/release.mjs <version> [--dry-run] [--allow-downgrade] [--tag <name>]');
if (!/^\d+\.\d+\.\d+$/.test(version)) fail('版本号必须是 x.y.z：' + version);

const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
// 默认拒绝回退，避免手滑把 latest 指回旧版；切换版本线（例如 2.2.x -> 0.2.x）时才显式加开关。
if (compareVersions(version, packageJson.version) <= 0 && !argv.includes('--allow-downgrade')) {
  fail('新版本必须大于当前版本 ' + packageJson.version + '（确实要切版本线请加 --allow-downgrade）');
}

for (const file of ['docs/changelog.md', 'docs/changelog.en.md']) {
  const body = readFileSync(file, 'utf8');
  if (!body.includes('## ' + version)) {
    fail(file + ' 缺少 "## ' + version + '" 条目，先人工写 changelog 再发布');
  }
}

const dirty = run('git', ['status', '--porcelain'])
  .split('\n')
  .filter((line) => line.trim().length > 0)
  .filter((line) => !/\.agent-master\/$/.test(line));
if (dirty.length > 0) {
  fail('工作树不干净，先提交或清理：\n' + dirty.join('\n'));
}

console.log('[release] 目标版本 ' + version + (dryRun ? '（dry-run）' : ''));

console.log('[release] 跑测试');
npm(['test']);
console.log('[release] 跑 verify');
npm(['run', 'verify']);

if (dryRun) {
  console.log('[release] dry-run 结束：测试与 verify 通过，未改版本、未发布');
  process.exit(0);
}

writeFileSync(
  'package.json',
  JSON.stringify({ ...packageJson, version }, null, 2) + '\n',
  'utf8',
);
run('git', ['add', 'package.json']);
run('git', ['commit', '-m', 'chore(release): ' + version]);
console.log('[release] 已提交版本号变更');

console.log('[release] 发布到官方 registry');
// npm 拒绝把 latest 隐式指回更低版本；显式声明 tag 才能切换版本线。
// 平时不需要 --tag，保持 npm 的默认行为（latest）。
const tagIndex = argv.indexOf('--tag');
const publishTag = tagIndex >= 0 ? argv[tagIndex + 1] : argv.includes('--allow-downgrade') ? 'latest' : undefined;
if (tagIndex >= 0 && !publishTag) fail('--tag 后面必须跟 tag 名称');
npm(publishTag ? ['publish', '--registry', REGISTRY, '--tag', publishTag] : ['publish', '--registry', REGISTRY]);

console.log('[release] 等待 registry 可见（最长 5 分钟）');
const deadline = Date.now() + VISIBILITY_TIMEOUT_MS;
let visible = false;
while (Date.now() < deadline) {
  await sleep(POLL_INTERVAL_MS);
  try {
    const published = npm(['view', packageJson.name + '@' + version, 'version', '--registry', REGISTRY]);
    if (published === version) {
      visible = true;
      break;
    }
  } catch {
    // 还没传播，继续等。
  }
}
if (!visible) fail('5 分钟内 registry 仍未可见，稍后手工 npm view 复核');

console.log('[release] 下载验证');
const dir = mkdtempSync(join(tmpdir(), 'lean-router-release-'));
writeFileSync(
  join(dir, 'package.json'),
  JSON.stringify({ name: 'release-check', private: true, type: 'module' }, null, 2),
  'utf8',
);
npm(['install', packageJson.name + '@' + version, '--registry', REGISTRY, '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: dir });
const installed = JSON.parse(readFileSync(join(dir, 'node_modules', packageJson.name, 'package.json'), 'utf8'));
if (installed.version !== version) fail('下载到的版本不符：' + installed.version + ' != ' + version);

console.log('[release] 完成：' + packageJson.name + '@' + version + ' 已发布并通过下载验证');
