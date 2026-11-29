// test/usage-ledger.test.mjs —— 加料件：live Usage 账本挂载（订阅、token-report、降级与卸载）
import test from 'node:test';
import assert from 'node:assert/strict';

import { apply, __internals } from 'dsh-lean-router/lean/usage-ledger';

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
  assert.equal(definition.input.hint, '[session|all]');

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
