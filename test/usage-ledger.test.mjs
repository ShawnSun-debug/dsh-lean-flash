// test/usage-ledger.test.mjs —— 加料件：live Usage 账本挂载（订阅、token-report、快照落盘、降级与卸载）
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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

