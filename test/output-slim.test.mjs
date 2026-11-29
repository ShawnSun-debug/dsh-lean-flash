// test/output-slim.test.mjs —— 机制 5：保守工具输出压缩（纯函数判据与 marker）
//
// 样本与期望串全部手写：期望值不从实现反算，只从「哪些行该保留、哪些该折叠」推出来。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COLLAPSE_MIN_LINES,
  SLIM_THRESHOLD_CHARS,
  slimContentBlocks,
  slimToolOutput,
} from '../lib/lean/output-slim.js';

/** 60 字符的重复行：折叠收益远大于 marker 自身长度。 */
const RULE = 'a'.repeat(60);
/** 默认阈值下不会被改写的短输出：连 3 行相同也不折叠（阈值优先）。 */
const SMALL = 'line one\nline two\nline two\nline two\n';
/** 10 行相同 + 首尾两行：625 字符。 */
const REPEATED = ['first line', ...Array(10).fill(RULE), 'done'].join('\n');
/**
 * 手写期望：保留第一行 + 折叠 marker（10 - 1 = 9 行）+ 结尾节省字符数 marker。
 * 节省 = 10 行原文（600 字符 + 9 个换行 = 609） - （1 行 60 字符 + 1 换行 + 33 字符 marker）= 515。
 */
const REPEATED_EXPECTED = 'first line\n' + RULE
  + '\n[... 9 identical lines collapsed]\ndone\n[... output compacted: 515 chars saved ...]';

test('未超过阈值时原样返回：短输出一个字都不改', () => {
  assert.equal(SLIM_THRESHOLD_CHARS, 2000);
  assert.equal(COLLAPSE_MIN_LINES, 3);
  assert.equal(slimToolOutput(SMALL), SMALL, '短输出里的 3 连相同行也不折叠');
  assert.equal(slimToolOutput('x'.repeat(2000)), 'x'.repeat(2000), '正好等于阈值不启用');
  assert.equal(slimToolOutput('x'), 'x');
});

test('超过阈值：10 行连续相同 → 保留一行 + 折叠 marker + 节省字符数 marker', () => {
  const out = slimToolOutput(REPEATED, { thresholdChars: 100 });
  assert.equal(out, REPEATED_EXPECTED);
  assert.match(out, /\[\.\.\. 9 identical lines collapsed\]/, 'marker 文本按约定');
  assert.match(out, /\[\.\.\. output compacted: 515 chars saved \.\.\.\]/, 'marker 报出节省的字符数');
  assert.ok(REPEATED.length > out.length, '压缩前后字符数为正收益');
});

test('连续不足 3 行的重复不折叠', () => {
  const twice = ['head', RULE, RULE, 'tail'].join('\n');
  assert.equal(slimToolOutput(twice, { thresholdChars: 50 }), twice);
});

test('两段互不相邻的重复各自折叠、各带一个 marker', () => {
  const twoRuns = [RULE, RULE, RULE, 'gap', RULE, RULE, RULE, 'tail'].join('\n');
  const out = slimToolOutput(twoRuns, { thresholdChars: 50 });
  assert.equal((out.match(/\[\.\.\. 2 identical lines collapsed\]/g) ?? []).length, 2);
  assert.match(out, /gap/, '块之间的行保留');
  assert.match(out, /tail/);
});

test('错误 / 异常 / 失败行永不折叠（连续 5 行也全部保留）', () => {
  const failure = 'Error: ECONNREFUSED connect 127.0.0.1:5432 failed';
  const mixed = [failure, failure, failure, failure, failure, 'pad', RULE, RULE, RULE, RULE, 'tail'].join('\n');
  const out = slimToolOutput(mixed, { thresholdChars: 100 });
  assert.equal((out.match(new RegExp(failure, 'g')) ?? []).length, 5, '5 行错误行一个不少');
  assert.match(out, /\[\.\.\. 3 identical lines collapsed\]/, '同一份输出里的普通重复行仍然折叠');
  assert.ok(out.length < mixed.length);
});

test('退出码 / traceback / 失败结论行同样受保护', () => {
  const guarded = [
    'process exited with code 1',
    'Traceback (most recent call last):',
    'npm run build failed',
  ];
  const input = guarded.map((line) => Array(3).fill(line)).flat().join('\n');
  assert.ok(input.length > 50);
  assert.equal(slimToolOutput(input, { thresholdChars: 50 }), input, '全是受保护行时原样返回');
});

test('文件路径行永不折叠（Windows 与 POSIX 各 3 行全部保留）', () => {
  const winPath = 'C:\\repo\\src\\lib\\toolface\\executor.js';
  const posixPath = '/home/user/project/src/main.ts';
  const input = [winPath, winPath, winPath, posixPath, posixPath, posixPath, RULE, RULE, RULE].join('\n');
  const out = slimToolOutput(input, { thresholdChars: 50 });
  assert.equal(out.split(winPath).length - 1, 3, 'Windows 路径全保留');
  assert.equal(out.split(posixPath).length - 1, 3, 'POSIX 路径全保留');
  assert.match(out, /\[\.\.\. 2 identical lines collapsed\]/, '普通重复行照常折叠');
});

test('非字符串与空串安全返回原值', () => {
  assert.equal(slimToolOutput(undefined), undefined);
  assert.equal(slimToolOutput(null), null);
  assert.equal(slimToolOutput(42), 42);
  assert.equal(slimToolOutput(''), '');
});

test('slimContentBlocks 只改 text 块、保留其余字段与未变化块的引用', () => {
  const untouched = [{ type: 'image', source: { data: 'x' } }, { type: 'text', text: 'short' }];
  assert.equal(slimContentBlocks(untouched), untouched, '无变化时返回原数组引用');

  const blocks = [
    { type: 'text', text: REPEATED, name: 'pwsh' },
    { type: 'text', text: 'tail' },
  ];
  const slimmed = slimContentBlocks(blocks, { thresholdChars: 100 });
  assert.notEqual(slimmed, blocks);
  assert.equal(slimmed[0].text, REPEATED_EXPECTED);
  assert.equal(slimmed[0].name, 'pwsh', '同一 block 的其他字段保留');
  assert.equal(slimmed[1], blocks[1], '未变化的块保持原引用');
});

// ===== JSON 文档：GT-17「不改 JSON 结构」=====
// code_run 的 content 恒为 JSON 文本（transport.renderJson），所以 JSON 路径绝不能按行
// 折叠顶层，只能递归压缩字符串值内部：键、数组长度、类型必须一个不差。

/** 一份 JSON 字符串值内部可折叠的重复块：40 行 × 60 字符。 */
const REPEATED_LINES = Array(40).fill(RULE).join('\n');

test('code_run 风格 JSON：只有字符串值内部折叠，JSON 结构 / 键 / 数组长度 / 类型不变', () => {
  const json = JSON.stringify({
    logs: [REPEATED_LINES, 'Error: boom failed'],
    result: { ok: true, count: 3 },
  }, null, 2);

  const out = slimToolOutput(json);
  const parsed = JSON.parse(out); // 不是合法 JSON 时这里就抛错

  assert.deepEqual(Object.keys(parsed), ['logs', 'result'], '键与顺序不变');
  assert.equal(parsed.logs.length, 2, '没有相邻重复元素时数组长度不变');
  assert.equal(parsed.logs[1], 'Error: boom failed', 'logs 内的错误行保留');
  assert.equal(typeof parsed.logs[0], 'string');
  assert.match(parsed.logs[0], /\[\.\.\. 39 identical lines collapsed\]/, 'marker 是字符串内容');
  assert.equal(typeof parsed.result.ok, 'boolean');
  assert.equal(parsed.result.count, 3, '数字类型与值不变');
  assert.ok(out.length < json.length, '压缩后确实更短');

  const bareMarker = out.split('\n').some((line) => /^\s*\[\.\.\. .*\]\s*$/.test(line));
  assert.equal(bareMarker, false, '顶层不出现裸 marker 行（marker 只能在字符串内）');
});

test('嵌套数组 / 对象里的长字符串同样只压缩内部，容器形状不变', () => {
  const json = JSON.stringify({ a: [{ b: REPEATED_LINES }], c: [[REPEATED_LINES]] }, null, 2);
  const parsed = JSON.parse(slimToolOutput(json));
  assert.equal(parsed.a.length, 1);
  assert.equal(Array.isArray(parsed.a[0]), false);
  assert.match(parsed.a[0].b, /identical lines collapsed/);
  assert.equal(parsed.c.length, 1);
  assert.equal(parsed.c[0].length, 1, '二维数组内层长度不变');
  assert.match(parsed.c[0][0], /identical lines collapsed/);
});

test('JSON 里全是受保护行时不折叠，原文逐字返回', () => {
  const errors = Array(40).fill('Error: boom failed').join('\n');
  const json = JSON.stringify({ logs: errors }, null, 2);
  assert.equal(slimToolOutput(json), json, '没有任何可折叠字符串时原样返回（不重排格式）');
});

test('没有可压缩字符串的 JSON 原样返回：不改缩进、不重排', () => {
  const json = JSON.stringify({ note: 'x'.repeat(2100), n: 1 }); // 单行 JSON，超过阈值
  assert.equal(slimToolOutput(json), json);
});

test('含超长整数 token 的 JSON 完全不碰（避免 JSON.parse 的精度损失）', () => {
  const json = JSON.stringify({ big: 9223372036854775807, logs: [REPEATED_LINES] }, null, 2);
  assert.equal(slimToolOutput(json), json);
});

// ===== 真实 code_run 形状：logs 是 string[]，重复日志是数组里多个相同元素 =====

/** 一条普通日志：60 条相同元素就是当前设计的零压缩反例。 */
const LOG_LINE = '[dsh] polling workspace/index: no changes';
/** 一条错误日志：受保护，永不折叠。 */
const ERROR_LOG = 'Error: ECONNREFUSED 127.0.0.1:5432';

test('60 条相同 log：折叠为「一条 + marker 元素」，显著变短且仍是合法 JSON', () => {
  const json = JSON.stringify({ logs: Array(60).fill(LOG_LINE), result: { ok: true } }, null, 2);
  const out = slimToolOutput(json);
  const parsed = JSON.parse(out);

  assert.deepEqual(parsed.logs, [LOG_LINE, '[... 59 identical lines collapsed]'], '保留第一条 + marker 元素');
  assert.deepEqual(Object.keys(parsed), ['logs', 'result'], '键不变');
  assert.equal(parsed.result.ok, true, '类型不变');
  assert.ok(out.length < json.length / 2, '显著变短（至少减半）');
  assert.equal(out.split('\n').some((line) => /^\s*\[\.\.\. .*\]\s*$/.test(line)), false, '顶层无裸 marker 行');
});

test('重复的错误行元素永不折叠，普通重复日志照常折叠', () => {
  const logs = [ERROR_LOG, ERROR_LOG, ERROR_LOG, ...Array(60).fill(LOG_LINE)];
  const json = JSON.stringify({ logs }, null, 2);
  const parsed = JSON.parse(slimToolOutput(json));

  assert.equal(parsed.logs.filter((line) => line === ERROR_LOG).length, 3, '错误行元素一个不少');
  assert.equal(parsed.logs.filter((line) => line === LOG_LINE).length, 1, '普通重复折叠为一条');
  assert.ok(parsed.logs.includes('[... 59 identical lines collapsed]'), 'marker 元素存在');
  assert.equal(parsed.logs.length, 5);
});

test('非重复的字符串数组原样返回（不重排、不改缩进）', () => {
  const logs = Array.from({ length: 60 }, (_, index) => `log line ${index}`);
  const json = JSON.stringify({ logs }, null, 2);
  assert.equal(slimToolOutput(json), json);
});

test('只有 2 个相邻相同元素时不折叠（N >= 2 才折叠）', () => {
  const logs = [LOG_LINE, LOG_LINE, ...Array.from({ length: 40 }, (_, index) => `unique line ${index}`)];
  const json = JSON.stringify({ logs, note: 'y'.repeat(2100) }, null, 2);
  const parsed = JSON.parse(slimToolOutput(json));
  assert.equal(parsed.logs.length, 42, '数组长度保持');
  assert.equal(parsed.logs.filter((line) => line === LOG_LINE).length, 2);
  assert.equal(parsed.logs.some((line) => line.includes('collapsed')), false);
});

test('数组里的非字符串元素不参与折叠', () => {
  const json = JSON.stringify({ items: [1, 1, 1, { a: 1 }, { a: 1 }], note: 'z'.repeat(2100) }, null, 2);
  assert.equal(slimToolOutput(json), json);
});
