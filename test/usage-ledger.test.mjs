// test/usage-ledger.test.mjs —— 加料件：live Usage 账本挂载（订阅、token-report、快照落盘、降级与卸载）
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { apply, __internals } from 'dsh-lean-router/lean/usage-ledger';

// 快照默认落在 <DSH_HOME>/storages/lean-router/：把 DSH_HOME 指到临时目录，
// 免得测试往真实 home 写文件（node --test 每个测试文件独立进程，互不影响）。
const TEST_HOME = mkdtempSync(join(tmpdir(), 'dsh-usage-ledger-home-'));
process.env.DSH_HOME = TEST_HOME;

const BASE_USAGE = {
  inputTokens: 10,
  outputTokens: 3,
  cacheReadTokens: 2,
  cacheWriteTokens: 1,
  reasoningTokens: 1,
};

function usage(overrides = {}) {
  return { ...BASE_USAGE, ...overrides };
}

function createLogger() {
  const warnings = [];
  return {
    warnings,
    warn(message) {
      warnings.push(message);
    },
  };
}

/** 最小假 ctx：on / commands.register 可观测；与 token-ledger-live.test.mjs 同风格。 */
function createFakeCtx({ on = true, commands = true, logger } = {}) {
  const listeners = new Map();
  const disposals = [];
  const registered = [];
  const ctx = { logger, disposals, registered };
  if (on) {
    ctx.on = (name, listener) => {
      const set = listeners.get(name) ?? new Set();
      set.add(listener);
      listeners.set(name, set);
      return () => {
        disposals.push(name);
        set.delete(listener);
      };
    };
    ctx.emit = (name, ...args) => {
      for (const listener of [...(listeners.get(name) ?? [])]) listener(...args);
    };
  }
  if (commands) {
    ctx.commands = {
      register(definition) {
        registered.push(definition);
        return () => {};
      },
    };
  }
  ctx.listenerCount = (name) => (listeners.get(name) ?? new Set()).size;
  return ctx;
}

function assistantEvent({
  seq,
  turn = 1,
  step = 2,
  time = 1_700_000_000_000 + seq,
  usage: eventUsage = usage(),
  message = { role: 'assistant', source: { kind: 'model', provider: 'fixture', model: 'fixture-model' } },
} = {}) {
  return {
    type: 'assistant/message',
    seq,
    time,
    data: { turn, step, message, stream: [], usage: eventUsage },
  };
}

function commandOf(ctx) {
  const definition = ctx.registered.find((entry) => entry.name === 'token-report');
  assert.ok(definition, 'token-report 命令已注册');
  return definition;
}

function invocation(sessionId, rawInput = '') {
  return { agent: { session: { id: sessionId } }, rawInput };
}

/** 独立的临时快照路径；父目录故意不存在，顺带验证写入时自动建目录。 */
function tempSnapshotPath(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-usage-ledger-snapshot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'storages', 'lean-router', 'token-report.json');
}

function readSnapshot(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

test('订阅 session/event 后 adapter.read 拿到一条 assistant/message usage 记录', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const ledger = __internals.createUsageLedger(ctx);

  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 7, turn: 2, step: 3 }));

  const records = ledger.adapter.read('session-a', 0);
  assert.equal(records.length, 1);
  assert.equal(records[0].seq, 7);
  assert.deepEqual(records[0].usage, usage());
  // 适配器与 /token-report all 的会话跟踪各一条订阅
  assert.equal(ctx.listenerCount('session/event'), 2);
  assert.deepEqual(logger.warnings, []);
});

test('token-report 返回 success，文本含记录数、prompt 总量与五项分项、最近一条 turn/step/seq', () => {
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx);
  const definition = commandOf(ctx);
  assert.equal(definition.input.hint, '[session|all|json]');

  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 7, turn: 2, step: 3 }));
  const result = definition.handler(invocation('session-a'));

  assert.equal(result.kind, 'success');
  for (const needle of [
    '记录 1 条',
    'prompt 总量 13',
    'input 10',
    'output 3',
    'cacheRead 2',
    'cacheWrite 1',
    'reasoning 1',
    'turn 2',
    'step 3',
    'seq 7',
  ]) {
    assert.ok(result.text.includes(needle), '命令文本缺 "' + needle + '"：' + result.text);
  }
});

test('没有任何记录时返回 success 并提示尚未采集', () => {
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx);

  const result = commandOf(ctx).handler(invocation('session-a'));

  assert.equal(result.kind, 'success');
  assert.ok(result.text.includes('记录 0 条'), result.text);
  assert.ok(
    result.text.includes('尚未采集到 usage，可能本会话还没有 assistant/message 事件'),
    result.text,
  );
});

test('enabled: false 时既不订阅也不注册命令', () => {
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx, { enabled: false });

  assert.equal(ctx.listenerCount('session/event'), 0);
  assert.equal(ctx.listenerCount('dispose'), 0);
  assert.equal(ctx.registered.length, 0);
});

test('ctx 缺少 commands 或 on 时不抛异常，命令仍可读到空账本', () => {
  const logger = createLogger();
  const noCommands = createFakeCtx({ commands: false, logger });
  assert.doesNotThrow(() => apply(noCommands));
  assert.equal(noCommands.listenerCount('session/event'), 2, '缺 commands 仍应订阅');
  assert.ok(logger.warnings.some((message) => message.includes('ctx.commands')));

  const noOn = createFakeCtx({ on: false, logger });
  assert.doesNotThrow(() => apply(noOn));
  assert.equal(noOn.registered.length, 1, '缺 on 仍注册命令（报告显示尚未采集）');
  const result = commandOf(noOn).handler(invocation('session-a'));
  assert.equal(result.kind, 'success');
  assert.match(result.text, /尚未采集到 usage/);

  assert.doesNotThrow(() => apply(null));
  assert.doesNotThrow(() => apply(undefined, undefined));
});

test('/token-report all 汇总已跟踪的多个会话', () => {
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx);

  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1, turn: 1, step: 1 }));
  ctx.emit('session/event', { id: 'session-b' }, assistantEvent({ seq: 2, turn: 2, step: 1 }));

  const result = commandOf(ctx).handler(invocation('session-a', 'all'));
  assert.equal(result.kind, 'success');
  assert.ok(result.text.includes('记录 2 条'), result.text);
  assert.ok(result.text.includes('2 个会话'), result.text);
  assert.ok(result.text.includes('prompt 总量 26'), result.text);
});

test('未知范围返回 error 且不抛', () => {
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx);

  const result = commandOf(ctx).handler(invocation('session-a', 'bogus'));
  assert.equal(result.kind, 'error');
  assert.match(result.text, /session\|all/);
});

test('宿主 dispose 后卸载适配器与跟踪订阅，重复卸载幂等', () => {
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx);
  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1 }));
  assert.equal(ctx.listenerCount('session/event'), 2);

  ctx.emit('dispose');
  assert.equal(ctx.listenerCount('session/event'), 0);
  assert.deepEqual(
    ctx.disposals.filter((name) => name === 'session/event').length,
    2,
    '适配器与跟踪订阅都被卸载',
  );

  assert.doesNotThrow(() => ctx.emit('dispose'));
});

test('默认快照路径落在 <DSH_HOME>/storages/lean-router/token-report.json', () => {
  assert.equal(
    __internals.resolveSnapshotPath(undefined),
    join(TEST_HOME, 'storages', 'lean-router', 'token-report.json'),
  );
  assert.equal(__internals.resolveSnapshotPath('  '), join(TEST_HOME, 'storages', 'lean-router', 'token-report.json'));
  assert.equal(__internals.resolveSnapshotPath('relative/report.json'), resolve('relative/report.json'));
  assert.deepEqual(
    __internals.resolveConfig(undefined),
    {
      enabled: true,
      snapshot: true,
      snapshotPath: join(TEST_HOME, 'storages', 'lean-router', 'token-report.json'),
    },
  );
  const customPath = join(TEST_HOME, 'custom-report.json');
  assert.deepEqual(__internals.resolveConfig({ snapshot: false, snapshotPath: customPath }), {
    enabled: true,
    snapshot: false,
    snapshotPath: customPath,
  });
});

test('记录一条 usage 后原子写出快照，结构为 updatedAt / totals / sessions', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  apply(ctx, { snapshotPath });

  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 7, turn: 2, step: 3 }));

  assert.ok(existsSync(snapshotPath), '快照文件应已创建（含缺失的父目录）');
  assert.equal(existsSync(snapshotPath + '.tmp'), false, '原子写不遗留 .tmp');
  const snapshot = readSnapshot(snapshotPath);
  assert.ok(Number.isFinite(Date.parse(snapshot.updatedAt)), 'updatedAt 应为 ISO 时间：' + snapshot.updatedAt);
  assert.deepEqual(snapshot.totals, {
    records: 1,
    prompt: 13,
    input: 10,
    cacheRead: 2,
    cacheWrite: 1,
    output: 3,
    reasoning: 1,
  });
  assert.deepEqual(Object.keys(snapshot.sessions), ['session-a']);
  const entry = snapshot.sessions['session-a'];
  assert.deepEqual(entry, {
    records: 1,
    prompt: 13,
    input: 10,
    cacheRead: 2,
    cacheWrite: 1,
    output: 3,
    reasoning: 1,
    lastTurn: 2,
    lastStep: 3,
    lastSeq: 7,
    updatedAt: entry.updatedAt,
  });
  assert.ok(Number.isFinite(Date.parse(entry.updatedAt)));
  assert.deepEqual(logger.warnings, []);
});

test('多条记录后 totals 与 sessions 聚合正确（prompt = input + cacheRead + cacheWrite）', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx, { snapshotPath });

  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1, turn: 1, step: 1 }));
  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({
    seq: 5,
    turn: 3,
    step: 4,
    usage: { inputTokens: 5, outputTokens: 7, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 2 },
  }));
  ctx.emit('session/event', { id: 'session-b' }, assistantEvent({
    seq: 2,
    turn: 2,
    step: 1,
    usage: { inputTokens: 20, outputTokens: 6, cacheReadTokens: 4, cacheWriteTokens: 2, reasoningTokens: 0 },
  }));

  const snapshot = readSnapshot(snapshotPath);
  assert.deepEqual(snapshot.totals, {
    records: 3,
    prompt: 44,
    input: 35,
    cacheRead: 6,
    cacheWrite: 3,
    output: 16,
    reasoning: 3,
  });
  assert.deepEqual(Object.keys(snapshot.sessions).sort(), ['session-a', 'session-b']);

  const a = snapshot.sessions['session-a'];
  assert.equal(a.records, 2);
  assert.equal(a.prompt, 18, '13 + 5');
  assert.equal(a.prompt, a.input + a.cacheRead + a.cacheWrite);
  assert.equal(a.lastTurn, 3);
  assert.equal(a.lastStep, 4);
  assert.equal(a.lastSeq, 5);

  const b = snapshot.sessions['session-b'];
  assert.equal(b.records, 1);
  assert.equal(b.prompt, 26, '20 + 4 + 2');
  assert.equal(b.prompt, b.input + b.cacheRead + b.cacheWrite);
  assert.equal(b.lastSeq, 2);
});

test('config.snapshot === false 时不写文件，json 口径报 missing', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  apply(ctx, { snapshotPath, snapshot: false });

  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1 }));

  assert.equal(existsSync(snapshotPath), false, '关闭快照后不应创建文件');
  assert.deepEqual(logger.warnings, []);
  // 记录本身照旧
  const text = commandOf(ctx).handler(invocation('session-a'));
  assert.equal(text.kind, 'success');
  assert.ok(text.text.includes('记录 1 条'), text.text);

  const json = commandOf(ctx).handler(invocation('session-a', 'json'));
  assert.equal(json.kind, 'success');
  assert.deepEqual(JSON.parse(json.text), { error: 'snapshot missing', path: snapshotPath });
});

test('写快照失败只 warn 一次，且不影响记录与命令', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-usage-ledger-fail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const blocker = join(dir, 'blocked');
  writeFileSync(blocker, 'not a directory', 'utf8');
  const snapshotPath = join(blocker, 'token-report.json');

  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  apply(ctx, { snapshotPath });

  // 写入失败绝不能冒泡到 session/event 的发布方
  assert.doesNotThrow(() => ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1 })));
  assert.doesNotThrow(() => ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 2 })));

  const failures = logger.warnings.filter((message) => message.includes('snapshot write failed'));
  assert.equal(failures.length, 1, '同一坏路径只 warn 一次：' + logger.warnings.join(' | '));
  assert.equal(existsSync(snapshotPath), false);
  assert.equal(commandOf(ctx).handler(invocation('session-a')).kind, 'success');
  assert.ok(commandOf(ctx).handler(invocation('session-a')).text.includes('记录 2 条'));
  // 快照缺失时 json 口径给出可解析的错误 JSON，而不是抛
  assert.deepEqual(
    JSON.parse(commandOf(ctx).handler(invocation('session-a', 'json')).text),
    { error: 'snapshot missing', path: snapshotPath },
  );
});

test('json 口径直接输出快照文件内容，与文件字节一致', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx, { snapshotPath });
  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 7, turn: 2, step: 3 }));

  const result = commandOf(ctx).handler(invocation('session-a', 'json'));
  assert.equal(result.kind, 'success');
  assert.equal(result.text, readFileSync(snapshotPath, 'utf8'));
  const parsed = JSON.parse(result.text);
  assert.deepEqual(parsed, readSnapshot(snapshotPath));
  assert.equal(parsed.totals.prompt, 13);
  assert.equal(parsed.sessions['session-a'].lastSeq, 7);
});

// ---- 逐轮明细 recent 与按版本聚合 byVersion（新增字段，老字段语义不变） ----

/** 构造一条 usage 记录（形状与 live.js 的 record 一致，可带 version 供聚合测试）。 */
function usageRecord({
  sessionId = 'session-a',
  turn = 1,
  step = 1,
  seq = 1,
  atMs = 1_700_000_000_000 + seq,
  version,
  usage: eventUsage = usage(),
} = {}) {
  const record = { sessionId, turn, step, seq, atMs, usage: eventUsage };
  if (version !== undefined) record.version = version;
  return record;
}

test('RECENT_CAP 上限常量导出为 200', () => {
  assert.equal(__internals.RECENT_CAP, 200);
  assert.equal(typeof __internals.RECENT_CAP, 'number');
});

test('recent 超过上限时丢最旧、条数恒为上限，byVersion 仍统计全部记录', () => {
  const cap = __internals.RECENT_CAP;
  const overflow = 50;
  const records = [];
  for (let i = 0; i < cap + overflow; i += 1) {
    records.push(usageRecord({ sessionId: 'session-' + i, turn: i, seq: i }));
  }

  const { recent, byVersion } = __internals.buildRecentAndByVersion(records, { version: '0.2.8' });

  assert.equal(recent.length, cap, '条数恒为上限');
  // 最旧 overflow 条被丢弃：窗口从第 overflow 条开始，最新一条在尾部
  assert.equal(recent[0].turn, overflow);
  assert.equal(recent[recent.length - 1].turn, cap + overflow - 1);
  assert.equal(recent.at(-1).session, 'session-' + (cap + overflow - 1));
  // 上限不影响版本聚合（byVersion 统计全部记录）
  assert.equal(byVersion['0.2.8'].records, cap + overflow);
});

test('byVersion 的 records/prompt/avgPrompt/firstAt/lastAt 按版本正确聚合', () => {
  const base = Date.parse('2024-01-01T00:00:00.000Z');
  const records = [
    usageRecord({
      seq: 1,
      atMs: base,
      version: '0.2.6',
      usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
    }),
    usageRecord({
      seq: 2,
      atMs: base + 1_000,
      version: '0.2.6',
      usage: { inputTokens: 20, outputTokens: 2, cacheReadTokens: 5, cacheWriteTokens: 0, reasoningTokens: 1 },
    }),
    usageRecord({
      seq: 3,
      atMs: base + 2_000,
      version: '0.2.7',
      usage: { inputTokens: 4, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
    }),
  ];

  const { byVersion } = __internals.buildRecentAndByVersion(records, { version: '0.2.8' });

  // 记录自带 version 优先，默认版本只在缺 version 时兜底
  assert.deepEqual(Object.keys(byVersion).sort(), ['0.2.6', '0.2.7']);
  const v6 = byVersion['0.2.6'];
  assert.equal(v6.records, 2);
  assert.equal(v6.prompt, 35, '10 + 25');
  assert.equal(v6.input, 30);
  assert.equal(v6.cacheRead, 5);
  assert.equal(v6.output, 3);
  assert.equal(v6.reasoning, 1);
  assert.equal(v6.avgPrompt, 18, 'Math.round(35 / 2) = 18');
  assert.equal(v6.firstAt, new Date(base).toISOString());
  assert.equal(v6.lastAt, new Date(base + 1_000).toISOString());

  const v7 = byVersion['0.2.7'];
  assert.equal(v7.records, 1);
  assert.equal(v7.prompt, 4);
  assert.equal(v7.avgPrompt, 4);
  assert.equal(v7.firstAt, v7.lastAt, '单条记录首尾同时间');

  // 缺 version 的记录落默认版本
  const mixed = __internals.buildRecentAndByVersion([usageRecord({ seq: 9 })], { version: '0.2.8' });
  assert.deepEqual(Object.keys(mixed.byVersion), ['0.2.8']);
  assert.equal(mixed.recent[0].version, '0.2.8');
});

test('recent 明细缺字段归一化为 0，绝不写 undefined', () => {
  const records = [
    { sessionId: 'session-a' }, // 除 sessionId 外全缺
    { sessionId: 'b'.repeat(40), turn: 2, step: 3, seq: 4, atMs: 1_700_000_000_000, usage: { inputTokens: 5 } },
    null, // 非对象记录被过滤，不产生条目
    'not-a-record',
  ];

  const { recent, byVersion } = __internals.buildRecentAndByVersion(records, {
    version: '0.2.8',
    updatedAt: '2024-05-01T00:00:00.000Z',
  });

  assert.equal(recent.length, 2, '只保留对象记录');
  const [bare, partial] = recent;
  for (const key of ['turn', 'step', 'prompt', 'input', 'cacheRead', 'cacheWrite', 'output', 'reasoning']) {
    assert.equal(bare[key], 0, '缺字段 ' + key + ' 归一化为 0');
  }
  assert.equal(bare.version, '0.2.8');
  assert.equal(bare.session, 'session-a');
  assert.equal(bare.at, '2024-05-01T00:00:00.000Z', '缺 atMs 时用快照 updatedAt 兜底');

  assert.equal(partial.input, 5);
  assert.equal(partial.cacheRead, 0);
  assert.equal(partial.prompt, 5);
  assert.equal(partial.step, 3);
  assert.equal(partial.session.length, 24, '会话 id 截断到 24 字符');
  assert.equal(partial.session, 'b'.repeat(24));

  // 任何条目都不含 undefined 值（JSON 序列化后也不出现 undefined）
  for (const entry of recent) {
    for (const [key, value] of Object.entries(entry)) {
      assert.notEqual(value, undefined, '字段 ' + key + ' 不应是 undefined');
    }
  }
  assert.ok(!JSON.stringify({ recent, byVersion }).includes('undefined'));
});

test('新增字段不改老字段语义：totals/sessions 与不传 extras 时逐值一致', () => {
  const recordsA = [
    usageRecord({ seq: 1 }),
    usageRecord({ seq: 5, turn: 3, step: 4, usage: { inputTokens: 5, outputTokens: 7, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 2 } }),
  ];
  const recordsB = [usageRecord({ sessionId: 'session-b', seq: 2, turn: 2, usage: { inputTokens: 20, outputTokens: 6, cacheReadTokens: 4, cacheWriteTokens: 2, reasoningTokens: 0 } })];
  const updatedAt = '2024-01-01T00:00:00.000Z';
  const statsById = {
    'session-a': __internals.summarizeRecords(recordsA),
    'session-b': __internals.summarizeRecords(recordsB),
  };
  const extras = __internals.buildRecentAndByVersion([...recordsA, ...recordsB], { version: '0.2.8', updatedAt });

  const legacy = __internals.buildSnapshotPayload(statsById, updatedAt);
  const extended = __internals.buildSnapshotPayload(statsById, updatedAt, extras);

  // 老字段值完全一致
  assert.deepEqual(extended.totals, legacy.totals);
  assert.deepEqual(extended.sessions, legacy.sessions);
  assert.deepEqual(extended.updatedAt, legacy.updatedAt);
  // 老形状不变（不传 extras 时只有三个键）
  assert.deepEqual(Object.keys(legacy), ['updatedAt', 'totals', 'sessions']);
  // 新字段追加在尾部且与传入内容一致
  assert.deepEqual(Object.keys(extended), ['updatedAt', 'totals', 'sessions', 'recent', 'byVersion']);
  assert.deepEqual(extended.recent, extras.recent);
  assert.deepEqual(extended.byVersion, extras.byVersion);
  // totals 仍等于 sessions 之和
  assert.equal(extended.totals.records, 3);
  assert.equal(extended.totals.prompt, legacy.sessions['session-a'].prompt + legacy.sessions['session-b'].prompt);
});

test('真实采集链路：快照落盘含 recent/byVersion，json 口径原样回放新字段', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  const ctx = createFakeCtx({ logger: createLogger() });
  apply(ctx, { snapshotPath });

  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 7, turn: 2, step: 3 }));

  const snapshot = readSnapshot(snapshotPath);
  assert.equal(Array.isArray(snapshot.recent), true);
  assert.equal(snapshot.recent.length, 1);
  const entry = snapshot.recent[0];
  assert.deepEqual(Object.keys(entry), [
    'at', 'session', 'turn', 'step', 'prompt', 'input',
    'cacheRead', 'cacheWrite', 'output', 'reasoning', 'version',
  ]);
  assert.equal(entry.session, 'session-a');
  assert.equal(entry.turn, 2);
  assert.equal(entry.step, 3);
  assert.equal(entry.prompt, 13);
  assert.equal(entry.input, 10);
  assert.equal(entry.cacheRead, 2);
  assert.equal(entry.cacheWrite, 1);
  assert.equal(entry.output, 3);
  assert.equal(entry.reasoning, 1);
  const version = __internals.packageVersion();
  assert.notEqual(version, 'unknown', '包版本应能从同目录 package.json 读到');
  assert.equal(entry.version, version);

  assert.equal(typeof snapshot.byVersion, 'object');
  assert.deepEqual(Object.keys(snapshot.byVersion), [version]);
  assert.equal(snapshot.byVersion[version].records, 1);
  assert.equal(snapshot.byVersion[version].prompt, 13);
  assert.equal(snapshot.byVersion[version].avgPrompt, 13);

  // json 口径回放同一份文件（含新字段）
  const json = commandOf(ctx).handler(invocation('session-a', 'json'));
  assert.deepEqual(JSON.parse(json.text), snapshot);
});

// ---------------------------------------------------------------------------
// 跨进程持久化：byVersion 累积、recent 延续、损坏降级、重启去重
// ---------------------------------------------------------------------------

/** 预置一份磁盘快照；目录缺失自动创建。 */
function seedSnapshot(snapshotPath, payload) {
  mkdirSync(dirname(snapshotPath), { recursive: true });
  writeFileSync(snapshotPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
}

/** 预置 recent 明细（字段与 buildRecentAndByVersion 产出同形）。 */
function seedRecentEntry(version, index, sessionId = 'session-old') {
  return {
    at: new Date(1_600_000_000_000 + index * 1000).toISOString(),
    session: sessionId,
    turn: index,
    step: 1,
    prompt: 13,
    input: 10,
    cacheRead: 2,
    cacheWrite: 1,
    output: 3,
    reasoning: 1,
    version,
  };
}

test('recordFromEvent 产出的记录带当前包版本', () => {
  const ctx = createFakeCtx({ logger: createLogger() });
  const ledger = __internals.createUsageLedger(ctx, { snapshot: false });
  ctx.emit('session/event', { id: 'session-v' }, assistantEvent({ seq: 1, turn: 1, step: 1 }));

  const records = ledger.adapter.read('session-v', 0);
  assert.equal(records.length, 1);
  assert.equal(records[0].version, __internals.packageVersion(), '每条记录自带 version，不依赖写盘时补');
  ledger.dispose();
});

test('写盘以磁盘快照为基线：旧版本聚合原样保留、当前版本由内存重算、recent 旧在前新在后', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  const currentVersion = __internals.packageVersion();
  const oldByVersion = {
    '0.2.6': {
      records: 3,
      prompt: 39,
      input: 30,
      cacheRead: 6,
      cacheWrite: 3,
      output: 9,
      reasoning: 3,
      avgPrompt: 13,
      firstAt: '2024-01-01T00:00:01.000Z',
      lastAt: '2024-01-01T00:00:03.000Z',
    },
    '0.2.7': {
      records: 1,
      prompt: 13,
      input: 10,
      cacheRead: 2,
      cacheWrite: 1,
      output: 3,
      reasoning: 1,
      avgPrompt: 13,
      firstAt: '2024-01-02T00:00:00.000Z',
      lastAt: '2024-01-02T00:00:00.000Z',
    },
    // 磁盘里已有「当前版本」的数字：必须被本进程内存重算覆盖，绝不采信
    [currentVersion]: {
      records: 999,
      prompt: 9999,
      input: 9999,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      avgPrompt: 1,
      firstAt: '2000-01-01T00:00:00.000Z',
      lastAt: '2000-01-01T00:00:00.000Z',
    },
  };
  const oldRecent = [seedRecentEntry('0.2.6', 1), seedRecentEntry('0.2.7', 2)];
  seedSnapshot(snapshotPath, {
    updatedAt: '2024-01-01T00:00:00.000Z',
    totals: { records: 4 },
    sessions: {},
    recent: oldRecent,
    byVersion: oldByVersion,
  });

  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  apply(ctx, { snapshotPath });
  ctx.emit('session/event', { id: 'session-new' }, assistantEvent({ seq: 100, turn: 3, step: 1 }));

  const snapshot = readSnapshot(snapshotPath);
  assert.deepEqual(snapshot.byVersion['0.2.6'], oldByVersion['0.2.6'], '0.2.6 聚合原样保留');
  assert.deepEqual(snapshot.byVersion['0.2.7'], oldByVersion['0.2.7'], '0.2.7 聚合原样保留');
  assert.equal(snapshot.byVersion[currentVersion].records, 1, '当前版本只由本进程内存重算，不叠加磁盘 999');
  assert.equal(snapshot.byVersion[currentVersion].prompt, 13);
  assert.equal(snapshot.recent.length, 3, '两条旧明细在前、一条新明细在后');
  assert.deepEqual(snapshot.recent.map((entry) => entry.session), ['session-old', 'session-old', 'session-new']);
  assert.equal(snapshot.recent[2].version, currentVersion);
  assert.ok(snapshot.recent.length <= __internals.RECENT_CAP);
  assert.equal(logger.warnings.filter((message) => message.includes('baseline')).length, 0, '正常基线不应告警');
});

test('快照文件是非法 JSON：不抛错、只 warn 一次、从空基线开始', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  mkdirSync(dirname(snapshotPath), { recursive: true });
  writeFileSync(snapshotPath, '{ "recent": [', 'utf8');

  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  apply(ctx, { snapshotPath });
  assert.doesNotThrow(() => {
    ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1, turn: 1, step: 1 }));
    ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 2, turn: 1, step: 2 }));
  });

  const baselineWarnings = logger.warnings.filter((message) => message.includes('snapshot baseline unreadable'));
  assert.equal(baselineWarnings.length, 1, '损坏文件只 warn 一次，不阻断也不刷屏');
  const snapshot = readSnapshot(snapshotPath);
  assert.equal(snapshot.recent.length, 2, '仍从空基线正常写盘');
  assert.deepEqual(Object.keys(snapshot.byVersion), [__internals.packageVersion()]);
  assert.equal(snapshot.byVersion[__internals.packageVersion()].records, 2);
});

test('快照缺少 recent/byVersion 字段：warn 一次并从空状态开始', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  seedSnapshot(snapshotPath, {
    updatedAt: '2024-01-01T00:00:00.000Z',
    totals: { records: 7 },
    sessions: {},
  });

  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  apply(ctx, { snapshotPath });
  ctx.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1, turn: 1, step: 1 }));

  const shapeWarnings = logger.warnings.filter((message) => message.includes('no recent/byVersion'));
  assert.equal(shapeWarnings.length, 1, '老格式快照只提示一次');
  const snapshot = readSnapshot(snapshotPath);
  assert.equal(snapshot.recent.length, 1);
  assert.deepEqual(Object.keys(snapshot.byVersion), [__internals.packageVersion()]);
  assert.equal(snapshot.byVersion[__internals.packageVersion()].records, 1);
});

test('重启模拟（同一文件两次 createUsageLedger）不产生重复计数', (t) => {
  const snapshotPath = tempSnapshotPath(t);
  const version = __internals.packageVersion();

  const ctx1 = createFakeCtx({ logger: createLogger() });
  apply(ctx1, { snapshotPath });
  ctx1.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1, turn: 1, step: 1 }));
  ctx1.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 2, turn: 1, step: 2 }));
  const first = readSnapshot(snapshotPath);
  assert.equal(first.byVersion[version].records, 2);
  assert.equal(first.recent.length, 2);
  ctx1.emit('dispose');

  const ctx2 = createFakeCtx({ logger: createLogger() });
  apply(ctx2, { snapshotPath });
  // 模拟 hydrate 重放前两条 + 一条新记录
  ctx2.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 1, turn: 1, step: 1 }));
  ctx2.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 2, turn: 1, step: 2 }));
  ctx2.emit('session/event', { id: 'session-a' }, assistantEvent({ seq: 3, turn: 2, step: 1 }));

  const second = readSnapshot(snapshotPath);
  assert.equal(second.byVersion[version].records, 3, '内存重算 3 条：不是 2+3=5，也不是 2+2=4');
  assert.equal(second.recent.length, 3, '重放条目按内容去重，不因跨重启翻倍');
  assert.deepEqual(second.recent.map((entry) => [entry.turn, entry.step]), [[1, 1], [1, 2], [2, 1]]);
  for (const entry of second.recent) assert.equal(entry.version, version);
});

test('升级场景（当前 0.2.9）：0.2.7/0.2.8 聚合逐字保留，当前版本只认内存，recent 封顶 200', () => {
  const baseline = {
    recent: [
      seedRecentEntry('0.2.8', 1, 'session-0.2.8'),
      seedRecentEntry('0.2.7', 2, 'session-0.2.7'),
    ],
    byVersion: {
      '0.2.7': {
        records: 2,
        prompt: 26,
        input: 20,
        cacheRead: 4,
        cacheWrite: 2,
        output: 6,
        reasoning: 2,
        avgPrompt: 13,
        firstAt: '2024-01-01T00:00:00.000Z',
        lastAt: '2024-01-01T00:00:02.000Z',
      },
      '0.2.8': {
        records: 4,
        prompt: 52,
        input: 40,
        cacheRead: 8,
        cacheWrite: 4,
        output: 12,
        reasoning: 4,
        avgPrompt: 13,
        firstAt: '2024-01-02T00:00:00.000Z',
        lastAt: '2024-01-02T00:00:03.000Z',
      },
      '0.2.9': {
        records: 99,
        prompt: 9999,
        input: 9999,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        reasoning: 0,
        avgPrompt: 1,
        firstAt: '2000-01-01T00:00:00.000Z',
        lastAt: '2000-01-01T00:00:00.000Z',
      },
    },
  };
  const memory = __internals.buildRecentAndByVersion([usageRecord({ seq: 1, turn: 9, version: '0.2.9' })], {
    version: '0.2.9',
  });
  const merged = __internals.mergeSnapshotExtras(baseline, memory, '0.2.9');

  assert.deepEqual(merged.byVersion['0.2.7'], baseline.byVersion['0.2.7'], '0.2.7 不被 0.2.9 冲掉');
  assert.deepEqual(merged.byVersion['0.2.8'], baseline.byVersion['0.2.8'], '0.2.8 不被 0.2.9 冲掉');
  assert.equal(merged.byVersion['0.2.9'].records, 1, '磁盘里当前版本的 99 一律丢弃');
  assert.equal(merged.byVersion['0.2.9'].prompt, 13);
  assert.deepEqual(
    merged.recent.map((entry) => entry.session),
    ['session-0.2.8', 'session-0.2.7', 'session-a'],
    '旧明细在前、本进程明细在后',
  );

  const many = Array.from({ length: 210 }, (_, index) => seedRecentEntry('0.2.8', index, 'session-old-' + index));
  const capped = __internals.mergeSnapshotExtras({ recent: many, byVersion: {} }, memory, '0.2.9');
  assert.equal(capped.recent.length, __internals.RECENT_CAP, '环形上限在合并层仍然兜底');
  assert.equal(capped.recent[capped.recent.length - 1].session, 'session-a');
});


