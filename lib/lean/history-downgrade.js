// dsh-lean-router · lib/lean/history-downgrade.js —— 加料件 · 旧工具结果降级（改写「模型可见的历史」）
//
// 目标：会话变长后，早期工具结果（几万字符的读文件/命令输出）仍在 prefix 里，每轮都要为它们付
// prompt token；把它们换成一行占位符，模型需要时可以重新读/重跑。批与批之间前缀保持稳定：
// 只有「未降级的工具结果 > DOWNGRADE_TRIGGER」才动一次，且永远保留最近 DOWNGRADE_KEEP 条原样。
//
// 机制（照抄宿主 @deepseek-ai/dsh-compaction-tool-result-pruner 的写法，证据：
// .agent-master/pruner-index.md L137-191 pruneSession）：
//   1. agent/pre-step 是 waterfall（dsh-agent/lib/types/runtime-types.d.ts L333-340）：
//      `(payload: { agent, messages, turn, step, signal, modelSelection }, next) => Promise<PreStepDecision>`，
//      每个 step 一次、历史定稿前；所以在这里改写 surface 会进入本次请求的 model-visible 历史。
//   2. 先 `session.append('compaction/prune', { shadowedRange, shadowedSeqs, shadowedTokenCount })`
//      记影子价格（事件 data 形状见宿主 SessionEventMap：
//      `{ shadowedRange: { start, end }, shadowedSeqs: SessionSeq[], shadowedTokenCount: number }`；
//      本仓抽取稿 pruner-index.md L159-166 同形）。
//   3. 再 `session.append('tool/result', { ...event.data, message: 裁剪后的 message },
//      { surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] })`
//      覆盖旧节点。原事件留在 append-only 日志里，replacement 通过 sourceEventSeqs 引用它，可重放。
//   4. tool/result 的 data 形状：`{ turn, step, message, error?, meta? }`
//      （dsh-session/lib/types/types.d.ts L382-396）；append 校验只要求 data 是对象，且
//      `error` 存在时 `message.isError === true`（dsh-session/lib/index.js L272-277）——
//      本模块跳过 isError 结果，因此不会触碰这条约束。
//
// 失败安全（本文件最重要的一条）：钩子体全部包在 try/catch 里，异常只 warn 一次、绝不 throw、
// 绝不 return 会阻断 step 的东西；读不到 session.surface / eventAt / deriveEventMessage / append
// 任何一个依赖就静默跳过（feature-detect），不改任何行为。
//
// 不静态 import 宿主包（仓库约定，见 lib/lean/delivery-gate.js L8-10）：
//   - message 不需要 freezeMessage（它只是 deepFreeze(structuredClone(x))，dsh-llm/lib/index.js L30-32），
//     session.append 自己会快照/冻结事件 data；这里用普通对象重建 message 即可。
//   - tokenMeter 通过 `ctx.reflect.get('tokenMeter')` 可选读取；未提供时返回 undefined 而不是抛
//     （cordis/lib/index.js L1347-1356），拿不到就跳过 compaction/prune 记录（不写假 token 数），
//     但替换照做 —— 模型可见历史变短这件事不依赖计价事件。

/** 未降级的工具结果超过这个条数才触发一次批量降级（严格大于）。 */
export const DOWNGRADE_TRIGGER = 32;

/** 无论阈值如何，最近这么多条工具结果永远保持原样（给模型留当前工作上下文）。 */
export const DOWNGRADE_KEEP = 6;

/** 已降级占位符的识别标记；占位符文本一定包含它，用于批与批之间跳过已处理的节点。 */
export const DOWNGRADE_MARK = '[... tool result downgraded to save context';

/** 插件名（preset 行 id / name 同源）。 */
export const name = 'lean-history-downgrade';

const TAG = '[lean-history-downgrade]';

/** 环境变量关闭开关：=0 时不注册钩子。 */
const ENV_OFF = 'DSH_LEAN_ROUTER_DOWNGRADE';

/**
 * 模块级 warn 去重：钩子每 step 都会跑，同一个故障不该每 step 刷一行日志。
 * 测试可用 `__internals.resetWarning()` 复位。
 */
let warnedOnce = false;

function describeError(error) {
  if (error && typeof error.message === 'string') return error.message;
  return String(error);
}

function warnOnce(ctx, message) {
  if (warnedOnce) return;
  warnedOnce = true;
  const logger = ctx && typeof ctx === 'object' ? ctx.logger : undefined;
  if (!logger || typeof logger.warn !== 'function') return;
  try {
    logger.warn(TAG + ' ' + message);
  } catch {
    // A logger must never break the step.
  }
}

/** 按 Unicode 码点计数（与宿主 pruner 同口径，不拆代理对）。 */
function codePointLength(text) {
  return Array.from(text).length;
}

/**
 * 占位符文本：一行，说明省掉了多少字符、以及怎么拿回原文。
 * @param elidedChars - 被省掉的字符数（码点）。
 * @returns 单行占位符。
 */
export function downgradeText(elidedChars) {
  const chars = Number.isFinite(elidedChars) && elidedChars > 0 ? Math.floor(elidedChars) : 0;
  return '[... tool result downgraded to save context: ' + chars
    + ' chars elided; re-run the tool or read the relevant slice if needed ...]';
}

/**
 * tool-result message 的文本字符总量（非 text 块不计；与宿主 measureContent 同口径）。
 * @param message - { content: ContentBlock[] } 形态的消息。
 * @returns 文本码点数。
 */
export function messageChars(message) {
  if (!message || !Array.isArray(message.content)) return 0;
  let chars = 0;
  for (const block of message.content) {
    if (block && block.type === 'text' && typeof block.text === 'string') {
      chars += codePointLength(block.text);
    }
  }
  return chars;
}

/**
 * 该 message 是否已经是降级占位符。
 * @param message - { content: ContentBlock[] } 形态的消息。
 * @returns true 表示已经降级过（跳过，避免重复改写）。
 */
export function isDowngradedMessage(message) {
  if (!message || !Array.isArray(message.content)) return false;
  for (const block of message.content) {
    if (block && block.type === 'text' && typeof block.text === 'string'
      && block.text.includes(DOWNGRADE_MARK)) {
      return true;
    }
  }
  return false;
}

/** 选项归一化：非法值静默回落到默认（纯函数，构造期绝不抛）。 */
function nonNegativeInt(value, fallback) {
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

function isResultLike(result) {
  return !!result && typeof result === 'object' && Number.isSafeInteger(result.seq) && result.seq >= 0;
}

/**
 * 选出本次要降级的工具结果 seq（纯函数，可脱离宿主单测）。
 *
 * 规则（顺序固定）：
 *   1. 按 seq 升序；最后 keep 条（默认 6）永不降级 —— 这是「最近工作上下文」窗口。
 *   2. keep 窗口之外，跳过 isError === true（错误结果保持原样）与 alreadyDowngraded === true
 *      （已降级的 surface 上已经变短，再动就是无谓改写）。
 *   3. 剩下的「可降级条数」严格大于 trigger（默认 32）才触发；否则返回空数组。
 *   4. 触发时返回窗口外全部尚未降级的 seq —— 一次批量降完，下一批要重新攒够阈值，
 *      批与批之间前缀不变。
 *
 * @param results - [{ seq, chars?, isError?, alreadyDowngraded? }]，顺序任意。
 * @param options - { trigger?, keep? } 覆盖默认阈值/保留条数。
 * @returns 按 seq 升序的待降级 seq 数组；不触发时为空数组。
 */
export function selectDowngradeTargets(results, options) {
  const list = Array.isArray(results) ? results.filter(isResultLike) : [];
  if (list.length === 0) return [];
  const opts = options && typeof options === 'object' ? options : {};
  const trigger = nonNegativeInt(opts.trigger, DOWNGRADE_TRIGGER);
  const keep = nonNegativeInt(opts.keep, DOWNGRADE_KEEP);
  const sorted = [...list].sort((a, b) => a.seq - b.seq);
  const keepStart = Math.max(0, sorted.length - keep);
  const targets = [];
  for (let index = 0; index < sorted.length; index++) {
    if (index >= keepStart) break;
    const result = sorted[index];
    if (result.isError === true) continue;
    if (result.alreadyDowngraded === true) continue;
    targets.push(result.seq);
  }
  return targets.length > trigger ? targets : [];
}

/**
 * 依赖探测：改历史需要的四件套齐了才动，缺任何一件静默跳过。
 * @param session - payload.agent.session。
 * @returns true 表示可以安全改写。
 */
export function isSupportedSession(session) {
  if (!session || typeof session !== 'object') return false;
  const surface = session.surface;
  return !!surface && Array.isArray(surface.nodes)
    && typeof session.eventAt === 'function'
    && typeof session.append === 'function'
    && typeof session.deriveEventMessage === 'function';
}

/**
 * 从当前 surface 收集工具结果（按 model-visible 顺序），只读。
 * @param session - 已通过 isSupportedSession 的会话。
 * @returns [{ seq, chars, isError, alreadyDowngraded, event, message }]
 */
export function collectToolResults(session) {
  const results = [];
  for (const seq of [...session.surface.nodes]) {
    const event = session.eventAt(seq);
    if (!event || event.type !== 'tool/result') continue;
    const message = session.deriveEventMessage(event);
    if (!message) continue;
    results.push({
      seq,
      chars: messageChars(message),
      isError: message.isError === true,
      alreadyDowngraded: isDowngradedMessage(message),
      event,
      message,
    });
  }
  return results;
}

/**
 * 可选读取 tokenMeter：cordis 的 reflect.get 在服务未提供时返回 undefined（不抛），
 * 因此不需要 inject 声明，也不会因为缺服务让插件不加载。
 */
function readTokenMeter(ctx) {
  try {
    const reflect = ctx && typeof ctx === 'object' ? ctx.reflect : undefined;
    if (!reflect || typeof reflect.get !== 'function') return null;
    const meter = reflect.get('tokenMeter');
    return meter && typeof meter.estimateMessage === 'function' ? meter : null;
  } catch {
    return null;
  }
}

/** 影子价格：拿不到 token 计量就返回 null（宁可不记，也不写假数字）。 */
function estimateShadowTokens(meter, message) {
  if (!meter) return null;
  try {
    const value = meter.estimateMessage(message);
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  } catch {
    return null;
  }
}

/**
 * 执行一次降级 pass（每 step 最多一批）。
 *
 * 只在上面的阈值满足时写日志；每个目标先记 compaction/prune 影子价格，再 append 替换事件。
 * @param session - payload.agent.session。
 * @param ctx - 插件上下文（可选 logger / reflect）。
 * @param options - { trigger?, keep? }。
 * @returns null（依赖不全，静默跳过）或 { targets, downgraded, charsRemoved }。
 */
export function downgradeSession(session, ctx, options) {
  if (!isSupportedSession(session)) return null;
  const opts = options && typeof options === 'object' ? options : {};
  const results = collectToolResults(session);
  const targets = selectDowngradeTargets(results, opts);
  const report = { targets, downgraded: [], charsRemoved: 0 };
  if (targets.length === 0) return report;
  const bySeq = new Map(results.map((result) => [result.seq, result]));
  const meter = readTokenMeter(ctx);
  for (const seq of targets) {
    const result = bySeq.get(seq);
    if (!result || !result.event) continue;
    const elided = result.chars;
    const placeholder = downgradeText(elided);
    const placeholderChars = codePointLength(placeholder);
    // 占位符不比方短就毫无收益，跳过（不制造「降级后更长」的历史）。
    if (elided <= 0 || placeholderChars >= elided) continue;
    const message = { ...result.message, content: [{ type: 'text', text: placeholder }] };
    const shadowTokens = estimateShadowTokens(meter, result.message);
    if (shadowTokens !== null) {
      session.append('compaction/prune', {
        shadowedRange: { start: seq, end: seq },
        shadowedSeqs: [seq],
        shadowedTokenCount: shadowTokens,
      });
    }
    session.append('tool/result', { ...result.event.data, message }, {
      surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
      sourceEventSeqs: [seq],
    });
    report.downgraded.push(seq);
    report.charsRemoved += elided - placeholderChars;
  }
  return report;
}

/**
 * 插件配置归一化：只认 `{ enabled?, trigger?, keep? }`；非法值回落默认，绝不抛。
 */
export function resolveConfig(config) {
  const source = config && typeof config === 'object' ? config : {};
  return {
    enabled: source.enabled !== false,
    trigger: nonNegativeInt(source.trigger, DOWNGRADE_TRIGGER),
    keep: nonNegativeInt(source.keep, DOWNGRADE_KEEP),
  };
}

/**
 * waterfall 体：任何异常都只 warn 一次，然后照常 `next()`，绝不阻断 step。
 * @param ctx - 插件上下文（可选 logger / reflect）。
 * @param payload - agent/pre-step payload。
 * @param next - waterfall 的下一段（宿主提供）。
 * @param options - { trigger?, keep? }，来自 apply 已归一化的配置。
 * @returns next() 的 PreStepDecision；next 不可调用时返回 undefined（不改决策）。
 */
export async function handlePreStep(ctx, payload, next, options) {
  try {
    const agent = payload && typeof payload === 'object' ? payload.agent : undefined;
    const session = agent && typeof agent === 'object' ? agent.session : undefined;
    if (session) downgradeSession(session, ctx, options);
  } catch (error) {
    warnOnce(ctx, 'history downgrade skipped this step: ' + describeError(error));
  }
  if (typeof next === 'function') return next();
  return undefined;
}

/**
 * 插件入口（形态与 lib/lean/usage-ledger.js 的 apply 一致）：
 * DSH_LEAN_ROUTER_DOWNGRADE=0 或 config.enabled === false 时不注册；构造期不抛任何异常。
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config);
  if (!resolved.enabled) return;
  // 环境变量读取也防御：非 Node 宿主（无 process）不得在构造期抛。
  const env = typeof process === 'object' && process ? process.env : undefined;
  if (env && env[ENV_OFF] === '0') return;
  const context = ctx && typeof ctx === 'object' ? ctx : {};
  if (typeof context.on !== 'function') {
    warnOnce(context, 'ctx.on is unavailable; ' + name + ' not registered');
    return;
  }
  // 配置闭包进 handler，绝不往 ctx 上写字段（会污染宿主上下文，也可能破坏服务代理）。
  const handlerConfig = { trigger: resolved.trigger, keep: resolved.keep };
  try {
    context.on('agent/pre-step', (payload, next) => handlePreStep(context, payload, next, handlerConfig));
  } catch (error) {
    warnOnce(context, 'could not register agent/pre-step: ' + describeError(error));
  }
}

/** 默认导出（插件行兼容形态，与命名导出同体）。 */
export default { name, apply };

/** 测试与集成内用的内部实现出口。 */
export const __internals = {
  TAG,
  ENV_OFF,
  probeTokenMeter: readTokenMeter,
  resetWarning() {
    warnedOnce = false;
  },
  isWarningLatched() {
    return warnedOnce;
  },
};
