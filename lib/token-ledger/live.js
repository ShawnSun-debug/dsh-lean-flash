import { createMemoryUsageAdapter } from './index.js';
import { packageVersion } from './package-version.js';

function usageKey(record) {
  return JSON.stringify([record.sessionId, record.turn, record.step, record.seq]);
}

function describeError(error) {
  if (error && typeof error.message === 'string') return error.message;
  return String(error);
}

/**
 * Map one `session/event` payload onto a Usage Record, or explain why it is not
 * part of the durable Usage ledger. Only `assistant/message` events that carry
 * `data.usage` participate; every other event is skipped without inventing
 * provider, model, or token values.
 */
function recordFromEvent(session, event) {
  if (!event || typeof event !== 'object') {
    return { skip: true, reason: 'event is not an object' };
  }
  if (event.type !== 'assistant/message') return { skip: true };
  if (!Number.isFinite(event.seq)) {
    return { skip: true, reason: 'assistant/message has no numeric seq' };
  }
  if (!Number.isFinite(event.time)) {
    return { skip: true, reason: 'assistant/message has no numeric time' };
  }
  const data = event.data;
  if (!data || typeof data !== 'object') {
    return { skip: true, reason: 'assistant/message has no data' };
  }
  const usage = data.usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return { skip: true };
  if (!Number.isFinite(data.turn) || !Number.isFinite(data.step)) {
    return { skip: true, reason: 'assistant/message has no numeric turn/step' };
  }
  const sessionId = session && session.id;
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    return { skip: true, reason: 'event has no session id' };
  }

  const record = {
    sessionId,
    turn: data.turn,
    step: data.step,
    seq: event.seq,
    atMs: event.time,
    usage,
    // 记录自带当前包版本：快照 byVersion 因此能按「记录优先、缺省回退包版本」分组，
    // 不必依赖写盘那一刻的包版本。packageVersion 与 usage-ledger 共用同一份缓存实现。
    version: packageVersion(),
  };
  const source = data.message && typeof data.message === 'object' ? data.message.source : undefined;
  if (source && typeof source === 'object') {
    if (typeof source.provider === 'string') record.provider = source.provider;
    if (typeof source.model === 'string') record.model = source.model;
  }
  return { skip: false, record };
}

/**
 * Live Usage adapter over the durable `session/event` feed.
 *
 * Subscribes once to the context's `session/event` emit hook and appends the
 * Usage Record of every `assistant/message` event that carries `usage`.
 * `read`/`watch` keep the semantics of {@link createMemoryUsageAdapter}, and
 * `hydrate` backfills events the subscription missed through
 * `session.snapshotEvents`. Every failure path degrades to "skip and warn":
 * usage capture must never break the host's append publication.
 *
 * @param ctx - plugin context; only `on` and `logger` are used.
 * @param options - optional logger override (`options.logger ?? ctx.logger`).
 * @returns `{ read, watch, hydrate, dispose }`.
 */
export function createLiveUsageAdapter(ctx = {}, options = {}) {
  const context = ctx && typeof ctx === 'object' ? ctx : {};
  const settings = options && typeof options === 'object' ? options : {};
  const logger = settings.logger ?? context.logger;
  // 已落账通知：只在 commit 真正新增一条记录后触发，供上层同步派生视图（如 token 快照）。
  const onRecord = typeof settings.onRecord === 'function' ? settings.onRecord : null;
  const adapter = createMemoryUsageAdapter();
  const committed = new Set();
  let disposed = false;
  let unsubscribe = null;

  function warn(message) {
    if (!logger || typeof logger.warn !== 'function') return;
    try {
      logger.warn('[token-ledger] ' + message);
    } catch {
      // A logger must never break usage capture.
    }
  }

  function commit(record) {
    const key = usageKey(record);
    if (committed.has(key)) return false;
    try {
      adapter.append(record);
    } catch (error) {
      warn('usage watcher failed: ' + describeError(error));
    }
    committed.add(key);
    if (onRecord !== null) {
      try {
        onRecord(record);
      } catch (error) {
        warn('onRecord callback failed: ' + describeError(error));
      }
    }
    return true;
  }

  function handleEvent(session, event) {
    if (disposed) return;
    const mapped = recordFromEvent(session, event);
    if (mapped.skip) {
      if (mapped.reason) warn('skipped session/event: ' + mapped.reason);
      return;
    }
    commit(mapped.record);
  }

  if (typeof context.on === 'function') {
    try {
      const disposer = context.on('session/event', handleEvent);
      if (typeof disposer === 'function') unsubscribe = disposer;
    } catch (error) {
      warn('could not subscribe to session/event: ' + describeError(error));
    }
  } else {
    warn('ctx.on is unavailable; live usage capture disabled');
  }

  /**
   * Backfill Usage Records from a session's event log.
   *
   * @param session - the session whose log is read; skipped when it cannot
   *   enumerate events.
   * @param afterSeq - last sequence number already known; only later events are
   *   read. Omitted or non-numeric means "from the start of the log".
   * @returns the number of newly recorded Usage Records.
   */
  function hydrate(session, afterSeq) {
    if (disposed) return 0;
    if (!session || typeof session.snapshotEvents !== 'function') {
      warn('hydrate skipped: session.snapshotEvents is unavailable');
      return 0;
    }
    const from = typeof afterSeq === 'number' && Number.isFinite(afterSeq) && afterSeq >= 0
      ? afterSeq + 1
      : undefined;
    let events;
    try {
      events = from === undefined ? session.snapshotEvents() : session.snapshotEvents(from);
    } catch (error) {
      warn('hydrate failed: ' + describeError(error));
      return 0;
    }
    if (!Array.isArray(events)) {
      warn('hydrate skipped: snapshotEvents returned no event list');
      return 0;
    }
    let added = 0;
    for (const event of events) {
      const mapped = recordFromEvent(session, event);
      if (mapped.skip) {
        if (mapped.reason) warn('hydrate skipped session/event: ' + mapped.reason);
        continue;
      }
      if (commit(mapped.record)) added += 1;
    }
    return added;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const stop = unsubscribe;
    unsubscribe = null;
    if (typeof stop !== 'function') return;
    try {
      stop();
    } catch (error) {
      warn('dispose failed: ' + describeError(error));
    }
  }

  return {
    read: adapter.read,
    watch: adapter.watch,
    hydrate,
    dispose,
  };
}
