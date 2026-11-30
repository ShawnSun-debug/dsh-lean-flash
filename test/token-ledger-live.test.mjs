import test from 'node:test';
import assert from 'node:assert/strict';

import { createLiveUsageAdapter } from 'dsh-lean-router/token-ledger/live';

import { packageVersion } from '../lib/token-ledger/package-version.js';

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

function createFakeCtx({ on = true, logger } = {}) {
  const listeners = new Map();
  const disposals = [];
  const ctx = {
    get: () => ({ create: () => undefined }),
    logger,
    disposals,
  };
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
  ctx.listenerCount = (name) => (listeners.get(name) ?? new Set()).size;
  return ctx;
}

function createSession(events = []) {
  const calls = [];
  return {
    id: 'session-a',
    calls,
    snapshotEvents(fromSeq, toSeqExclusive) {
      calls.push([...arguments]);
      const list = typeof events === 'function' ? events() : events;
      return list
        .filter((event) => fromSeq === undefined || event.seq >= fromSeq)
        .filter((event) => toSeqExclusive === undefined || event.seq < toSeqExclusive);
    },
  };
}

function assistantEvent({
  seq,
  turn = 1,
  step = 2,
  time = 1_700_000_000_000 + seq,
  usage: eventUsage = usage(),
  source = { kind: 'model', provider: 'fixture', model: 'fixture-model' },
  message = { role: 'assistant', source },
  data,
  type = 'assistant/message',
} = {}) {
  return {
    type,
    seq,
    time,
    data: data ?? { turn, step, message, stream: [], usage: eventUsage },
  };
}

test('live adapter maps assistant/message usage into a Usage Record', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();

  ctx.emit('session/event', session, assistantEvent({ seq: 7, turn: 2, step: 3 }));

  assert.equal(ctx.listenerCount('session/event'), 1);
  assert.deepEqual(adapter.read('session-a', 0), [{
    sessionId: 'session-a',
    turn: 2,
    step: 3,
    seq: 7,
    provider: 'fixture',
    model: 'fixture-model',
    atMs: 1_700_000_000_007,
    usage: usage(),
    // 每条记录自带当前包版本（跨进程 byVersion 聚合依赖它，缺省回退包版本的兜底不再被依赖）
    version: packageVersion(),
  }]);
  assert.deepEqual(logger.warnings, []);
});

test('live adapter ignores unrelated events and messages without usage', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();

  ctx.emit('session/event', session, assistantEvent({ seq: 1, type: 'tool/result' }));
  ctx.emit('session/event', session, assistantEvent({ seq: 2, type: 'assistant/attempt' }));
  ctx.emit('session/event', session, {
    type: 'assistant/message',
    seq: 3,
    time: 1_700_000_000_003,
    data: { turn: 1, step: 2, message: { role: 'assistant' }, stream: [] },
  });
  ctx.emit('session/event', session, {
    type: 'assistant/message',
    seq: 4,
    time: 1_700_000_000_004,
    data: { turn: 1, step: 2, message: { role: 'assistant' }, stream: [], usage: null },
  });

  assert.deepEqual(adapter.read('session-a', 0), []);
  assert.deepEqual(logger.warnings, []);
});

test('live adapter keeps provider and model undefined when the source does not carry them', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();

  ctx.emit('session/event', session, assistantEvent({ seq: 1, message: { role: 'assistant' } }));
  ctx.emit('session/event', session, assistantEvent({
    seq: 2,
    message: { role: 'assistant', source: { kind: 'tool', callId: 'call-1' } },
  }));

  const records = adapter.read('session-a', 0);
  assert.equal(records.length, 2);
  for (const record of records) {
    assert.equal(Object.hasOwn(record, 'provider'), false);
    assert.equal(Object.hasOwn(record, 'model'), false);
  }
  assert.deepEqual(logger.warnings, []);
});

test('live adapter skips malformed event shapes with a warning and never throws', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();

  assert.doesNotThrow(() => {
    ctx.emit('session/event', session, null);
    ctx.emit('session/event', session, 'not-an-event');
    ctx.emit('session/event', session, {
      type: 'assistant/message',
      seq: 1,
      time: 1_700_000_000_001,
      data: { turn: 'one', step: 2, message: { role: 'assistant' }, stream: [], usage: usage() },
    });
    ctx.emit('session/event', session, {
      type: 'assistant/message',
      time: 1_700_000_000_002,
      data: { turn: 1, step: 2, message: { role: 'assistant' }, stream: [], usage: usage() },
    });
  });

  assert.deepEqual(adapter.read('session-a', 0), []);
  assert.equal(logger.warnings.length, 4);
  for (const message of logger.warnings) assert.match(message, /session\/event/);
});

test('live adapter requires a session id and skips events without one', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });

  ctx.emit('session/event', undefined, assistantEvent({ seq: 1 }));
  ctx.emit('session/event', {}, assistantEvent({ seq: 2 }));

  assert.deepEqual(adapter.read('session-a', 0), []);
  assert.equal(logger.warnings.length, 2);
});

test('live adapter deduplicates a re-delivered event and keeps the first usage', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();
  const seen = [];
  adapter.watch('session-a', 0, (record) => seen.push(record.seq));

  ctx.emit('session/event', session, assistantEvent({ seq: 5, usage: usage({ inputTokens: 10 }) }));
  ctx.emit('session/event', session, assistantEvent({ seq: 5, usage: usage({ inputTokens: 999 }) }));

  const records = adapter.read('session-a', 0);
  assert.equal(records.length, 1);
  assert.equal(records[0].usage.inputTokens, 10);
  assert.deepEqual(seen, [5]);
});

test('live adapter watch replays sorted records and streams new ones', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();
  const seen = [];

  ctx.emit('session/event', session, assistantEvent({ seq: 2 }));
  ctx.emit('session/event', session, assistantEvent({ seq: 1 }));
  const stop = adapter.watch('session-a', 0, (record) => seen.push(record.seq));
  ctx.emit('session/event', session, assistantEvent({ seq: 3 }));

  assert.deepEqual(seen, [1, 2, 3]);
  assert.deepEqual(adapter.read('session-a', 2).map((record) => record.seq), [3]);

  stop();
  ctx.emit('session/event', session, assistantEvent({ seq: 4 }));
  assert.deepEqual(seen, [1, 2, 3]);
  assert.deepEqual(adapter.read('session-a', 3).map((record) => record.seq), [4]);
});

test('live adapter hydrate backfills events strictly after afterSeq', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const events = [
    assistantEvent({ seq: 3, type: 'tool/result' }),
    assistantEvent({ seq: 4 }),
    {
      type: 'assistant/message',
      seq: 5,
      time: 1_700_000_000_005,
      data: { turn: 1, step: 2, message: { role: 'assistant' }, stream: [] },
    },
    assistantEvent({ seq: 6 }),
  ];
  const session = createSession(events);

  assert.equal(adapter.hydrate(session, 4), 1);
  assert.deepEqual(session.calls, [[5]]);
  assert.deepEqual(adapter.read('session-a', 0).map((record) => record.seq), [6]);

  assert.equal(adapter.hydrate(session), 1);
  assert.deepEqual(session.calls[1], []);
  assert.deepEqual(adapter.read('session-a', 0).map((record) => record.seq), [4, 6]);
  assert.deepEqual(logger.warnings, []);
});

test('live adapter hydrate does not duplicate events already delivered live', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();
  const seen = [];
  adapter.watch('session-a', 0, (record) => seen.push(record.seq));

  ctx.emit('session/event', session, assistantEvent({ seq: 5 }));
  const replay = createSession([assistantEvent({ seq: 5 }), assistantEvent({ seq: 6 })]);

  assert.equal(adapter.hydrate(replay, 4), 1);
  assert.deepEqual(seen, [5, 6]);
  assert.deepEqual(adapter.read('session-a', 0).map((record) => record.seq), [5, 6]);
});

test('live adapter degrades when the context cannot subscribe', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ on: false, logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });

  assert.equal(typeof adapter.read, 'function');
  assert.equal(typeof adapter.watch, 'function');
  assert.equal(typeof adapter.hydrate, 'function');
  assert.equal(typeof adapter.dispose, 'function');
  assert.deepEqual(adapter.read('session-a', 0), []);
  assert.equal(logger.warnings.length, 1);
  assert.match(logger.warnings[0], /ctx\.on/);
  assert.doesNotThrow(() => adapter.dispose());
  assert.doesNotThrow(() => adapter.dispose());

  assert.doesNotThrow(() => {
    const bare = createLiveUsageAdapter(null);
    assert.deepEqual(bare.read('session-a', 0), []);
    bare.dispose();
    createLiveUsageAdapter(undefined, null).dispose();
  });
});

test('live adapter falls back to ctx.logger when options.logger is absent', () => {
  const ctxLogger = createLogger();
  const ctx = createFakeCtx({ logger: ctxLogger });
  createLiveUsageAdapter(ctx);

  ctx.emit('session/event', createSession(), null);
  assert.equal(ctxLogger.warnings.length, 1);
});

test('live adapter hydrate degrades on missing or hostile sessions', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });

  assert.equal(adapter.hydrate(undefined), 0);
  assert.equal(adapter.hydrate({}), 0);
  assert.equal(adapter.hydrate({
    id: 'session-a',
    snapshotEvents() {
      throw new Error('boom');
    },
  }), 0);
  assert.equal(adapter.hydrate({ id: 'session-a', snapshotEvents: () => 'not-an-array' }), 0);

  assert.equal(logger.warnings.length, 4);
  for (const message of logger.warnings) assert.match(message, /hydrate/);
});

test('live adapter dispose unsubscribes, is idempotent and tolerates a throwing disposer', () => {
  const logger = createLogger();
  const ctx = createFakeCtx({ logger });
  const adapter = createLiveUsageAdapter(ctx, { logger });
  const session = createSession();

  ctx.emit('session/event', session, assistantEvent({ seq: 1 }));
  adapter.dispose();

  assert.deepEqual(ctx.disposals, ['session/event']);
  assert.equal(ctx.listenerCount('session/event'), 0);
  ctx.emit('session/event', session, assistantEvent({ seq: 2 }));
  assert.deepEqual(adapter.read('session-a', 0).map((record) => record.seq), [1]);

  assert.doesNotThrow(() => adapter.dispose());
  assert.deepEqual(ctx.disposals, ['session/event']);

  const hostile = createFakeCtx({ logger });
  hostile.on = () => () => {
    throw new Error('dispose boom');
  };
  const hostileAdapter = createLiveUsageAdapter(hostile, { logger });
  assert.doesNotThrow(() => hostileAdapter.dispose());
  assert.doesNotThrow(() => hostileAdapter.dispose());
});
