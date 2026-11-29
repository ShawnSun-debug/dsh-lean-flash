// dsh-lean-router · lib/lean/usage-ledger.js —— 加料件 · live Usage 账本挂载点
//
// 背景：lib/token-ledger/live.js 的 createLiveUsageAdapter 已能订阅 session/event、只收
// 带 usage 的 assistant/message 并按 session/turn/step/seq 去重落账，但此前没有任何地方
// 调用它，运行时完全不采集。本模块把它挂到宿主 preset：
//   1. 创建 live adapter（订阅失败由适配器自己 warn 降级，绝不抛）；
//   2. 注册斜杠命令 token-report（[session|all]），读账本 + createTokenReport 生成报告；
//   3. 宿主 dispose 时卸载适配器与订阅，重复卸载幂等。
// 与 live.js 同口径：所有失败路径只 warn 不抛 —— 账本采集不得破坏宿主。
// 数据同源：报告字段 = lib/token-ledger/index.js 的 createTokenReport
// （usage.prompt = input + cacheRead + cacheWrite，五项分项由 normalizeUsage 补零）。
import { createTokenReport } from '../token-ledger/index.js';
import { createLiveUsageAdapter } from '../token-ledger/live.js';

export const name = 'lean-usage-ledger';

// cordis 4 的注入声明：未声明的服务属性在 apply 里读取会抛
// `cannot get property "commands" without inject`，宿主创建会话即失败
// （agent-preset/invalid）。声明后 cordis 会等 commands 就绪再加载本插件，
// 命令缝不存在时插件只是不挂载，绝不打断宿主启动。
export const inject = ['commands'];

const TAG = '[lean-usage-ledger]';
const COMMAND_NAME = 'token-report';
const SCOPES = ['session', 'all'];
// 会话跟踪只服务于 /token-report all，上限与 delivery-gate 的 SESSION_CAP 同量级。
const SESSION_CAP = 200;
const EMPTY_HINT = '尚未采集到 usage，可能本会话还没有 assistant/message 事件';

function describeError(error) {
  if (error && typeof error.message === 'string') return error.message;
  return String(error);
}

function warn(ctx, message) {
  const logger = ctx && typeof ctx === 'object' ? ctx.logger : undefined;
  if (!logger || typeof logger.warn !== 'function') return;
  try {
    logger.warn(TAG + ' ' + message);
  } catch {
    // A logger must never break usage capture.
  }
}

/**
 * 归一化插件配置：只认 `{ enabled?: boolean }`，缺省开启；显式 false 才关闭。
 * 非对象 / 未知键不抛，按默认值继续（配置错误不该让宿主启动失败）。
 */
export function resolveConfig(config) {
  const source = config && typeof config === 'object' ? config : {};
  return { enabled: source.enabled !== false };
}

/** 从命令 invocation 里取当前会话 id（host 端 agent.session.id；测试可传裸对象）。 */
function sessionIdOf(invocation) {
  if (invocation === undefined || invocation === null || typeof invocation !== 'object') return null;
  const agent = invocation.agent;
  const candidates = [
    agent && agent.session && agent.session.id,
    agent && agent.sessionId,
    invocation.session && invocation.session.id,
    invocation.sessionId,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return null;
}

/**
 * 把 createTokenReport 的结果排成命令文本。
 * 必含：记录条数、prompt 总量（input+cacheRead+cacheWrite）、五项分项、最近一条 turn/step/seq。
 * 没有任何记录时返回 success 文案（尚未采集），不返回空串。
 */
function formatReport(report, { scope = 'session', sessions = [] } = {}) {
  const entries = Array.isArray(report.entries) ? report.entries : [];
  const usage = report.usage ?? {};
  const n = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  const where = scope === 'all'
    ? 'all · ' + sessions.length + ' 个会话'
    : 'session · ' + (sessions.length > 0 ? sessions[0] : '未知会话');
  const head = 'token-report · ' + where + ' · 记录 ' + entries.length + ' 条';
  if (entries.length === 0) return head + '\n' + EMPTY_HINT;
  const last = entries[entries.length - 1];
  return [
    head,
    'prompt 总量 ' + n(usage.prompt) + '（input ' + n(usage.inputTokens) + ' + cacheRead '
      + n(usage.cacheReadTokens) + ' + cacheWrite ' + n(usage.cacheWriteTokens) + '）',
    '分项：input ' + n(usage.inputTokens) + ' · output ' + n(usage.outputTokens)
      + ' · cacheRead ' + n(usage.cacheReadTokens) + ' · cacheWrite ' + n(usage.cacheWriteTokens)
      + ' · reasoning ' + n(usage.reasoningTokens),
    '最近一条：turn ' + n(last.turn) + ' · step ' + n(last.step) + ' · seq ' + n(last.seq),
  ].join('\n');
}

/**
 * 账本运行时：live adapter + 会话跟踪 + token-report handler + dispose。
 *
 * @param ctx - 插件上下文；只用 `on` 与 `logger`。缺 `on` 时适配器自身降级，本模块不抛。
 * @returns `{ adapter, handler, readRecords, dispose, seenSessions }`。
 */
export function createUsageLedger(ctx) {
  const adapter = createLiveUsageAdapter(ctx);
  const seenSessions = [];
  const seen = new Set();
  let trackerOff = null;
  let disposed = false;

  // 跟踪出现过的会话，供 `/token-report all` 汇总；与适配器各用一条订阅，互不共享内部状态。
  if (ctx && typeof ctx.on === 'function') {
    try {
      const off = ctx.on('session/event', (session) => {
        const id = session && typeof session.id === 'string' ? session.id : null;
        if (id === null || id.length === 0 || seen.has(id)) return;
        if (seenSessions.length >= SESSION_CAP) {
          seen.delete(seenSessions.shift());
        }
        seen.add(id);
        seenSessions.push(id);
      });
      if (typeof off === 'function') trackerOff = off;
    } catch (error) {
      warn(ctx, 'could not track sessions for ' + COMMAND_NAME + ': ' + describeError(error));
    }
  }

  /**
   * 按范围读记录：session = 当前会话（取不到会话时退回已跟踪集合）；all = 已跟踪 ∪ 当前。
   * 单会话读失败只 warn 跳过，不让一条坏记录毁掉整份报告。
   */
  function readRecords(invocation, scope) {
    const current = sessionIdOf(invocation);
    const sessions = [];
    const push = (id) => {
      if (typeof id === 'string' && id.length > 0 && !sessions.includes(id)) sessions.push(id);
    };
    if (scope === 'all') {
      for (const id of seenSessions) push(id);
      push(current);
    } else if (current !== null) {
      push(current);
    } else {
      for (const id of seenSessions) push(id);
    }
    const records = [];
    for (const id of sessions) {
      try {
        records.push(...adapter.read(id, 0));
      } catch (error) {
        warn(ctx, 'read failed for session ' + id + ': ' + describeError(error));
      }
    }
    return { records, sessions };
  }

  /** 命令 handler：返回 `{ kind: 'success'|'error', text }`（与 /band 同形态）。 */
  function handler(invocation) {
    if (disposed) return { kind: 'error', text: '/' + COMMAND_NAME + ' 已随插件卸载' };
    const raw = invocation && typeof invocation.rawInput === 'string'
      ? invocation.rawInput.trim().toLowerCase()
      : '';
    const scope = raw.length === 0 ? 'session' : raw;
    if (!SCOPES.includes(scope)) {
      warn(ctx, 'unknown scope "' + raw + '"; expected session or all');
      return { kind: 'error', text: '/' + COMMAND_NAME + ' 未知范围 "' + raw + '"，用法：/' + COMMAND_NAME + ' [session|all]' };
    }
    try {
      const collected = readRecords(invocation, scope);
      const report = createTokenReport({ records: collected.records });
      return { kind: 'success', text: formatReport(report, { scope, sessions: collected.sessions }) };
    } catch (error) {
      warn(ctx, 'report failed: ' + describeError(error));
      return { kind: 'error', text: '/' + COMMAND_NAME + ' 生成报告失败：' + describeError(error) };
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      adapter.dispose();
    } catch (error) {
      warn(ctx, 'adapter dispose failed: ' + describeError(error));
    }
    const off = trackerOff;
    trackerOff = null;
    if (typeof off !== 'function') return;
    try {
      off();
    } catch (error) {
      warn(ctx, 'listener dispose failed: ' + describeError(error));
    }
  }

  return { adapter, handler, readRecords, dispose, seenSessions };
}

/**
 * 插件入口（形态与 lib/lean/delivery-gate.js 的 apply 一致）。
 *
 * enabled: false 时既不订阅 session/event 也不注册命令；宿主在模块加载阶段不会被猜测性采集。
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config);
  if (!resolved.enabled) return;
  const ledger = createUsageLedger(ctx);
  const context = ctx && typeof ctx === 'object' ? ctx : {};
  const commands = context.commands;

  if (commands && typeof commands.register === 'function') {
    try {
      commands.register({
        name: COMMAND_NAME,
        description: 'Report the live Usage ledger captured from assistant/message events',
        input: { hint: '[session|all]' },
        handler: (invocation) => ledger.handler(invocation),
      });
    } catch (error) {
      warn(context, 'could not register /' + COMMAND_NAME + ': ' + describeError(error));
    }
  } else {
    warn(context, 'ctx.commands is unavailable; /' + COMMAND_NAME + ' not registered');
  }

  // 宿主卸载：优先走 dispose 事件；订阅不到就靠 ctx.effect/宿主自行回收，绝不让挂载失败。
  if (typeof context.on === 'function') {
    try {
      context.on('dispose', () => {
        ledger.dispose();
      });
    } catch (error) {
      warn(context, 'could not hook dispose: ' + describeError(error));
    }
  } else {
    warn(context, 'ctx.on is unavailable; usage-ledger dispose hook disabled');
  }
}

/** 默认导出（插件行兼容形态，与命名导出同体）。 */
export default { name, inject, apply };

/** 测试与集成内用的内部实现出口（不进公开契约文档）。 */
export const __internals = {
  resolveConfig,
  sessionIdOf,
  formatReport,
  createUsageLedger,
  COMMAND_NAME,
  EMPTY_HINT,
  SESSION_CAP,
  TAG,
};
