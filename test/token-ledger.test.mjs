import test from 'node:test';
import assert from 'node:assert/strict';

import { captureRequestSnapshot, createMemoryUsageAdapter, createTokenReport } from 'dsh-lean-router/token-ledger';

function usage(seq, inputTokens = 10) {
  return {
    sessionId: 'session-a',
    turn: 1,
    step: 2,
    seq,
    provider: 'fixture',
    model: 'fixture-model',
    atMs: 1_700_000_000_000 + seq,
    usage: {
      inputTokens,
      outputTokens: 3,
      cacheReadTokens: 2,
      cacheWriteTokens: 1,
      reasoningTokens: 1,
    },
  };
}

test('UsageAdapter.read deduplicates, sorts and applies after/to bounds', () => {
  const adapter = createMemoryUsageAdapter([
    usage(4, 40),
    usage(2, 20),
    usage(3, 30),
    usage(2, 999),
    { ...usage(1, 10), turn: 2 },
    { ...usage(1, 11), step: 1 },
  ]);

  assert.deepEqual(adapter.read('session-a', 0).map((entry) => [entry.turn, entry.step, entry.seq]), [
    [1, 1, 1],
    [1, 2, 2],
    [1, 2, 3],
    [1, 2, 4],
    [2, 2, 1],
  ]);
  assert.equal(adapter.read('session-a', 0).find((entry) => entry.turn === 1 && entry.step === 2 && entry.seq === 2).usage.inputTokens, 20);
  assert.deepEqual(adapter.read('session-a', 2, 3).map((entry) => entry.seq), [3]);
  assert.deepEqual(adapter.read('session-b', 0), []);
});

test('UsageAdapter.watch replays afterSeq and streams sorted unique records', () => {
  const adapter = createMemoryUsageAdapter([usage(2, 20), usage(1, 10)]);
  const seen = [];
  const stop = adapter.watch('session-a', 0, (record) => seen.push(record.seq));

  assert.deepEqual(seen, [1, 2]);
  adapter.append(usage(4, 40), usage(3, 30), usage(3, 999));
  adapter.append({ ...usage(9, 90), sessionId: 'session-b' });
  assert.deepEqual(seen, [1, 2, 3, 4]);
  assert.equal(adapter.read('session-a', 0).find((record) => record.seq === 3).usage.inputTokens, 30);

  stop();
  adapter.append(usage(5, 50));
  assert.deepEqual(seen, [1, 2, 3, 4]);
});

test('UsageAdapter keeps first writes and never pushes duplicate appends', () => {
  const first = usage(1, 10);
  const adapter = createMemoryUsageAdapter([first, usage(1, 999)]);
  const seen = [];
  const stop = adapter.watch('session-a', 0, (record) => seen.push(record));

  assert.deepEqual(seen, [first]);
  const next = usage(2, 20);
  adapter.append(next, usage(2, 999), usage(1, 999));

  assert.deepEqual(seen, [first, next]);
  assert.deepEqual(adapter.read('session-a', 0), [first, next]);
  stop();
});

test('RequestSnapshot captures metadata without request or tool definition content', () => {
  const snapshot = captureRequestSnapshot({
    sessionId: 'session-a',
    turn: 1,
    step: 2,
    seq: 7,
    headerHash: 'sha256:header',
    messages: ['raw prompt'],
    tools: [
      { name: 'read', schemaHash: 'sha256:read', description: 'raw tool description' },
      { name: 'edit', schemaHash: 'sha256:edit', parameters: { type: 'object' } },
    ],
    partitionChars: { system: 100, context: 200, toolOutput: 300 },
    taskResult: {
      terminal: 'success',
      artifacts: ['lib/token-ledger/index.js'],
      errors: [],
      output: 'raw task output',
    },
  });

  assert.deepEqual(snapshot, {
    sessionId: 'session-a',
    turn: 1,
    step: 2,
    seq: 7,
    headerHash: 'sha256:header',
    tools: [
      { name: 'read', schemaHash: 'sha256:read' },
      { name: 'edit', schemaHash: 'sha256:edit' },
    ],
    partitionChars: { system: 100, context: 200, toolOutput: 300 },
    taskResult: {
      terminal: 'success',
      artifacts: ['lib/token-ledger/index.js'],
      errors: [],
    },
  });
});

test('RequestSnapshot rejects raw prompt, body and toolOutput fields', () => {
  for (const field of ['prompt', 'body', 'toolOutput']) {
    assert.throws(
      () => captureRequestSnapshot({ sessionId: 'session-a', seq: 1, [field]: 'raw secret' }),
      new RegExp('raw field "' + field + '"'),
    );
  }
});

test('TokenReport associates snapshots by session, turn, step and seq', () => {
  const records = [
    { ...usage(7, 10), turn: 2, step: 3 },
    { ...usage(7, 20), turn: 2, step: 4 },
    { ...usage(7, 30), turn: 1, step: 3 },
  ];
  const snapshots = records.map((record) => captureRequestSnapshot({
    sessionId: record.sessionId,
    turn: record.turn,
    step: record.step,
    seq: record.seq,
    headerHash: `sha256:${record.turn}-${record.step}`,
  }));
  const report = createTokenReport({ records, snapshots });

  assert.deepEqual(report.entries.map((entry) => [
    entry.turn,
    entry.step,
    entry.seq,
    entry.snapshot.headerHash,
  ]), [
    [1, 3, 7, 'sha256:1-3'],
    [2, 3, 7, 'sha256:2-3'],
    [2, 4, 7, 'sha256:2-4'],
  ]);
});

test('TokenReport totals host Usage and keeps requestSnapshots separate', () => {
  const snapshot = captureRequestSnapshot({
    sessionId: 'session-a',
    turn: 1,
    step: 2,
    seq: 1,
    headerHash: 'sha256:header',
    partitionChars: { context: 120 },
  });
  const taskResult = {
    terminal: 'success',
    toolCalls: ['read', { name: 'edit' }],
    artifacts: ['lib/token-ledger/index.js'],
    errors: [],
  };
  const report = createTokenReport({
    records: [usage(2, 20), usage(1, 10)],
    snapshots: [snapshot],
    taskResult,
    assertions: {
      expectedTerminal: 'success',
      requiredTools: ['read'],
      requiredArtifacts: ['lib/token-ledger/index.js'],
      forbiddenErrors: ['TIMEOUT'],
    },
  });

  assert.equal(report.pass, true);
  assert.deepEqual(report.reasons, []);
  assert.deepEqual(report.usage, {
    inputTokens: 30,
    outputTokens: 6,
    cacheReadTokens: 4,
    cacheWriteTokens: 2,
    reasoningTokens: 2,
    prompt: 36,
  });
  assert.equal(Object.hasOwn(report.usage, 'promptTokens'), false);
  assert.equal(Object.hasOwn(report.usage, 'freshTokens'), false);
  assert.deepEqual(report.entries[0].usage, {
    inputTokens: 10,
    outputTokens: 3,
    cacheReadTokens: 2,
    cacheWriteTokens: 1,
    reasoningTokens: 1,
    prompt: 13,
  });
  assert.deepEqual(report.entries[0].snapshot, snapshot);
  assert.deepEqual(report.entries[1].snapshot, null);
  assert.deepEqual(report.entries.map((entry) => [entry.seq, entry.atMs]), [
    [1, 1_700_000_000_001],
    [2, 1_700_000_000_002],
  ]);
  assert.deepEqual(report.requestSnapshots, [snapshot]);
  assert.equal(Object.hasOwn(report, 'attribution'), false);
  assert.deepEqual(report.taskResult, taskResult);
});

test('TokenReport fails only on explicit assertion mismatches and explains each reason', () => {
  const report = createTokenReport({
    records: [usage(1)],
    snapshots: [],
    taskResult: {
      terminal: 'failed',
      toolCalls: [{ name: 'edit' }],
      artifacts: ['other.js'],
      errors: ['TIMEOUT'],
    },
    assertions: {
      expectedTerminal: 'success',
      requiredTools: ['read'],
      requiredArtifacts: ['lib/token-ledger/index.js'],
      forbiddenErrors: ['TIMEOUT'],
    },
  });

  assert.equal(report.pass, false);
  assert.deepEqual(report.reasons, [
    'expected terminal "success", got "failed"',
    'missing required tool "read"',
    'missing required artifact "lib/token-ledger/index.js"',
    'forbidden error "TIMEOUT"',
  ]);
});

test('TokenReport derives successRate from explicit assertions', () => {
  const passing = createTokenReport({
    records: [usage(1)],
    taskResult: { terminal: 'success' },
    assertions: { expectedTerminal: 'success' },
  });
  assert.equal(passing.pass, true);
  assert.deepEqual(passing.reasons, []);
  assert.equal(passing.successRate, 1);

  const failing = createTokenReport({
    records: [usage(1)],
    taskResult: { terminal: 'failed' },
    assertions: { expectedTerminal: 'success' },
  });
  assert.equal(failing.pass, false);
  assert.deepEqual(failing.reasons, ['expected terminal "success", got "failed"']);
  assert.equal(failing.successRate, 0);
});

test('package exposes the token-ledger subpath', async () => {
  const publicModule = await import('dsh-lean-router/token-ledger');
  assert.equal(typeof publicModule.createMemoryUsageAdapter, 'function');
  assert.equal(typeof publicModule.captureRequestSnapshot, 'function');
  assert.equal(typeof publicModule.createTokenReport, 'function');
});
