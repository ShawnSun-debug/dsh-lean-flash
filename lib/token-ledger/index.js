function definedFields(source, keys) {
  const result = {};
  for (const key of keys) {
    if (source[key] !== undefined) result[key] = source[key];
  }
  return result;
}

export function captureRequestSnapshot(input) {
  for (const field of ['prompt', 'body', 'toolOutput']) {
    if (Object.hasOwn(input, field)) {
      throw new Error('RequestSnapshot: raw field "' + field + '" is not allowed');
    }
  }
  const snapshot = definedFields(input, ['sessionId', 'turn', 'step', 'seq', 'headerHash']);
  if (input.tools !== undefined) {
    snapshot.tools = input.tools.map((tool) => definedFields(tool, ['name', 'schemaHash']));
  }
  if (input.partitionChars !== undefined) {
    snapshot.partitionChars = { ...input.partitionChars };
  }
  if (input.taskResult !== undefined) {
    snapshot.taskResult = definedFields(input.taskResult, ['terminal', 'artifacts', 'errors']);
  }
  return snapshot;
}

function compareUsageRecords(left, right) {
  return left.turn - right.turn
    || left.step - right.step
    || left.seq - right.seq;
}

const USAGE_FIELDS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens'];

function normalizeUsage(usage) {
  const normalized = {};
  for (const field of USAGE_FIELDS) normalized[field] = usage[field] ?? 0;
  normalized.prompt = normalized.inputTokens + normalized.cacheReadTokens + normalized.cacheWriteTokens;
  return normalized;
}

function snapshotKey(snapshot) {
  return JSON.stringify([snapshot.sessionId, snapshot.seq]);
}

export function createTokenReport({
  records = [],
  snapshots = [],
  taskResult = {},
  assertions = {},
} = {}) {
  const attributionByKey = new Map(snapshots.map((snapshot) => [snapshotKey(snapshot), snapshot]));
  const entries = [...records].sort(compareUsageRecords).map((record) => ({
    ...definedFields(record, ['sessionId', 'turn', 'step', 'seq', 'provider', 'model']),
    usage: normalizeUsage(record.usage),
    snapshot: attributionByKey.get(snapshotKey(record)) ?? null,
  }));
  const usage = normalizeUsage({});
  for (const entry of entries) {
    for (const field of USAGE_FIELDS) usage[field] += entry.usage[field];
  }
  usage.prompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;

  const toolNames = new Set((taskResult.toolCalls ?? []).map((call) => typeof call === 'string' ? call : call.name));
  const artifacts = new Set(taskResult.artifacts ?? []);
  const errors = new Set(taskResult.errors ?? []);
  const reasons = [];
  if (assertions.expectedTerminal !== undefined && taskResult.terminal !== assertions.expectedTerminal) {
    reasons.push('expected terminal "' + assertions.expectedTerminal + '", got "' + taskResult.terminal + '"');
  }
  for (const tool of assertions.requiredTools ?? []) {
    if (!toolNames.has(tool)) reasons.push('missing required tool "' + tool + '"');
  }
  for (const artifact of assertions.requiredArtifacts ?? []) {
    if (!artifacts.has(artifact)) reasons.push('missing required artifact "' + artifact + '"');
  }
  for (const error of assertions.forbiddenErrors ?? []) {
    if (errors.has(error)) reasons.push('forbidden error "' + error + '"');
  }

  return {
    entries,
    attribution: snapshots,
    usage,
    taskResult,
    assertions,
    pass: reasons.length === 0,
    reasons,
  };
}

function usageKey(record) {
  return JSON.stringify([record.sessionId, record.turn, record.step, record.seq]);
}

export function createMemoryUsageAdapter(initialRecords = []) {
  const records = new Map();
  const watchers = new Set();
  for (const record of initialRecords) records.set(usageKey(record), record);

  function read(sessionId, afterSeq = 0, toSeq) {
    return [...records.values()]
      .filter((record) => record.sessionId === sessionId
        && record.seq > afterSeq
        && (toSeq === undefined || record.seq <= toSeq))
      .sort(compareUsageRecords);
  }

  return {
    read,

    append(...newRecords) {
      const addedKeys = new Set();
      for (const record of newRecords) {
        const key = usageKey(record);
        if (!records.has(key)) addedKeys.add(key);
        records.set(key, record);
      }
      for (const watcher of watchers) {
        const pending = [...addedKeys]
          .map((key) => records.get(key))
          .filter((record) => record.sessionId === watcher.sessionId && record.seq > watcher.afterSeq)
          .sort(compareUsageRecords);
        for (const record of pending) watcher.callback(record);
      }
    },

    watch(sessionId, afterSeq, callback) {
      const watcher = { sessionId, afterSeq, callback };
      watchers.add(watcher);
      for (const record of read(sessionId, afterSeq)) callback(record);
      return () => watchers.delete(watcher);
    },
  };
}
