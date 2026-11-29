// dsh-lean-router · lib/lean/history-budget.js —— 机制 6：工具结果的会话历史体积预算（同步纯函数）
//
// 口径（ticket: history_budget）：
//   - 实测本机 21844 轮 usage：prompt 的 96.6% 是 cacheRead（每轮均值 131.8k），
//     历史部分约占每轮 prompt 的 83%，静态底座只占约 17%。也就是说，压底座
//     每轮只赚 17% 的零头，而历史会在之后每一轮被反复计费——压历史的边际收益
//     高一个数量级。
//   - 杠杆点选在「工具结果进入会话历史之前」：一条 50k 字符的搜索结果一旦入历史，
//     后续每一轮都要为它付一次 50k；改成入历史前就砍到预算内，之后的每一轮都省。
//
// 与 lib/lean/output-slim.js 的分工（两者串行，不互相替代）：
//   - slim 只折叠「相邻完全相同的行」，判据极保守，对「长但每行都不同」的输出无效；
//   - budget 负责「超长就砍中段」，保留头尾，并把中间的错误行带回来。
//   调用方（lib/toolface/executor.js）先 slim 再 budget：先折叠省掉廉价的部分，
//   再对仍然超长的结果砍中段，两步都只改 content、不改 value。
//
// 三条不可退让的红线（为什么这样设计）：
//   1. 合法 JSON 绝不截断。工具结果里最常见的形状就是 JSON（code_run 的 content
//      恒为 JSON 文本），而「砍中段」几乎必然把它变成不可解析的残句。模型随后
//      每次 parse 都失败、被迫重读，省下的字符立刻以更多轮次还回去。既有事实
//      GT-18「JSON 必须保持可解析」已经钉住这条约束，这里保持一致：宁可放弃
//      这次压缩，让这条结果超预算，也不交出一份 parse 不了的 JSON。
//   2. 错误行永不丢弃。错误 / 异常 / traceback / 退出码 / 失败结论是「为什么失败」
//      的唯一线索；把它砍掉，模型只能原样重跑同一条命令——那一轮 prompt 的代价
//      远高于带回这几十行。所以砍中段之前先扫一遍，最多带回 20 行、总长不超过
//      预算的 10%，附在 marker 后面。
//   3. 结果恒短于原文，且幂等。恒短保证压缩不会让历史变大；幂等保证重复 finalize
//      （或多个包装器叠加）不会在文本里堆出第二个、第三个省略标记。幂等由两道
//      机制保证：结果长度已落进预算时直接早退，以及「文本里已有本模块 marker」
//      时的兜底早退（自定义模板同样适用）。
//
// 零依赖、同步、纯函数：不读会话、不碰宿主上下文，可脱离宿主单测。
// 注意：本模块只产出「模型可见文本」，值的处理在其调用方（lib/toolface/executor.js）。

/**
 * 默认体积预算（字符数，按 UTF-16 code unit 计，与 String#length 同口径）。
 *
 * 必须**低于**宿主 `tool-result-pruner` 的 8192 阈值，否则永远轮不到本模块生效：
 * 宿主会先把超 8192 的结果压成 4096 + marker + 1024 = 5159 字符。实测（GT-27/GT-28）
 * 在 12000 阈值下本模块一次都没触发过，表面上工具结果最大正好 5159。
 */
export const HISTORY_BUDGET_CHARS = 4000;

/** 头部保留比例：0.6。 */
export const HEAD_RATIO = 0.6;

/** 尾部保留比例：0.4。 */
export const TAIL_RATIO = 0.4;

/** 尾部至少保留的字符数（预算极小时按比例退让，见 resolveTailFloor）。 */
export const TAIL_MIN_CHARS = 400;

/** 带回的错误行条数上限。 */
export const ERROR_LINE_LIMIT = 20;

/** 带回的错误行总长度上限（占预算的比例）。 */
export const ERROR_BUDGET_RATIO = 0.1;

/** 省略标记里的占位符：渲染时替换成被省略的字符数。 */
export const ELIDED_PLACEHOLDER = '{elided}';

/**
 * 默认省略标记。必须同时给出「被省略了多少字符」与「怎么拿回来」：
 * 前者让模型知道是否值得重读，后者让它知道恢复手段是 offset/limit 或更窄的查询，
 * 否则它只会把同一条命令原样再跑一次。
 */
export const DEFAULT_MARKER_TEMPLATE = '[... {elided} chars elided by lean history budget; '
  + 're-read the omitted range (offset/limit) or run a narrower query ...]';

/**
 * 「这一行不能随便丢」的判据：错误、异常、traceback、失败、退出码、以及结论行。
 * 与 output-slim.js 的保护行判据同源（那边用于「不折叠」，这边用于「中段带回」），
 * 但这里不复制文件路径判据：路径行在长输出里太多，会吃光 10% 的错误行额度。
 */
const ERROR_LINE_PATTERNS = [
  // 英文：错误 / 异常 / 堆栈 / 失败
  /\b(?:error|errors|exception|exceptions|traceback)\b/i,
  /\bfail(?:ed|ure|ures|ing)?\b/i,
  /\b(?:fatal|panic|crash|denied|refused|stderr)\b/i,
  // 退出码 / 非零状态
  /\bexit\s*(?:code|status)\b/i,
  /\b(?:exited\s+with|non-?zero)\b/i,
  // 中文口径
  /(?:错误|异常|失败|退出码|无法|抛出)/,
  // 结论行：整行以结论词开头，或直接出现结论词
  /^\s*(?:summary|conclusion|result|verdict|totals?)\b/i,
  /(?:结论|总结)/,
];

/** 预算解析：非正数 / 非数字回落到默认值。 */
function resolveBudget(options) {
  const value = options?.budgetChars;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : HISTORY_BUDGET_CHARS;
}

/** 模板解析：非空字符串才生效，回落到默认模板。 */
function resolveTemplate(options) {
  const value = options?.markerTemplate;
  return typeof value === 'string' && value.length > 0 ? value : DEFAULT_MARKER_TEMPLATE;
}

/** 渲染省略标记：占位符替换成数字；模板没留占位符时补一段计数，保证标记永远带得出字数。 */
function renderMarker(template, elided) {
  if (template.includes(ELIDED_PLACEHOLDER)) {
    return template.split(ELIDED_PLACEHOLDER).join(String(elided));
  }
  return `${template} (${elided} chars elided)`;
}

/** 正则元字符转义（用于把 marker 模板变成「是否已截断」的检测式）。 */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 「文本里已经有本模块的 marker」的检测式。
 * 占位符换成 `\d+`，因此同一模板在不同省略字数下生成的标记都能命中；
 * 自定义模板（含没留占位符的）走同一套逻辑，不需要额外分支。
 */
function markerPattern(template) {
  return new RegExp(template.split(ELIDED_PLACEHOLDER).map(escapeRegExp).join('\\d+'));
}

/** 该行是否属于「必须带回」的错误 / 结论行。 */
export function isErrorLine(line) {
  return typeof line === 'string' && ERROR_LINE_PATTERNS.some((pattern) => pattern.test(line));
}

/**
 * 从即将被丢弃的中段里挑回错误 / 结论行。
 *
 * 额度两道：行数上限 {@link ERROR_LINE_LIMIT}，总长上限占预算 {@link ERROR_BUDGET_RATIO}。
 * 单行比整个额度还长时裁到额度上限（保留最左，错误类型与首个原因通常在最左），
 * 并立刻停止——宁可少带几行，也不能让一行撑爆额度、把结果顶回预算之上。
 *
 * @param segment - 即将被省略的中段原文。
 * @param cap - 错误行总长度上限（字符数）。
 * @returns 带回的行（不含换行符）；没有命中时为空数组。
 */
function collectErrorLines(segment, cap) {
  if (segment.length === 0 || cap <= 0) return [];
  const lines = segment.split(/\r?\n/);
  const kept = [];
  let used = 0;
  for (const line of lines) {
    if (kept.length >= ERROR_LINE_LIMIT) break;
    if (!isErrorLine(line)) continue;
    // 行间换行符也计入额度，保证拼接后的错误块整体不超过 cap。
    const separator = kept.length > 0 ? 1 : 0;
    const room = cap - used - separator;
    if (room <= 0) break;
    if (line.length > room) {
      kept.push(line.slice(0, room));
      break;
    }
    kept.push(line);
    used += line.length + separator;
  }
  return kept;
}

/**
 * 尾部下限：默认 {@link TAIL_MIN_CHARS}，但不超过可用额度的一半。
 * 预算被调用方调到很小（测试 / 预检）时按比例退让，否则尾巴会把头挤成负数。
 */
function resolveTailFloor(available) {
  return Math.min(TAIL_MIN_CHARS, Math.max(1, Math.floor(available / 2)));
}

/** 按 0.6 / 0.4 把可用额度分成头尾两段（尾部不低于下限）。 */
function splitBudget(available, total) {
  const tail = Math.min(
    Math.max(Math.round(available * TAIL_RATIO), resolveTailFloor(available)),
    total,
  );
  const head = Math.min(Math.max(available - tail, 0), Math.max(total - tail, 0));
  return { head, tail };
}

/**
 * 把一段超预算文本砍成「头 + marker + 错误行 + 尾」。
 *
 * marker 与错误行本身也占预算，所以不能直接按 budget 分头尾：先把当前头尾下
 * marker 与错误行的实际开销量出来，再把剩下的额度重分给头尾，迭代收敛。
 * marker 长度只在省略字数的位数变化时变（最多两三个字符），错误行取自随头尾
 * 收缩而只增不减的中段，因此 3 轮足够稳定。
 *
 * @param text - 已确认超过预算、且不是合法 JSON 的文本。
 * @param budget - 体积预算。
 * @param template - 省略标记模板。
 * @returns 截断后的文本；无法真正缩短时返回 `undefined`，由调用方保留原文。
 */
function truncateMiddle(text, budget, template) {
  const total = text.length;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const errorCap = Math.max(1, Math.floor(budget * ERROR_BUDGET_RATIO));

  let { head, tail } = splitBudget(budget, total);
  for (let pass = 0; pass < 3; pass += 1) {
    const middle = text.slice(head, total - tail);
    const marker = renderMarker(template, middle.length);
    const errorLines = collectErrorLines(middle, errorCap);
    const errorBlock = errorLines.length > 0 ? errorLines.join(eol).length + eol.length : 0;
    // 头尾之外还有：marker、错误块、以及 join 用的换行（最多两条）。
    const overhead = marker.length + errorBlock + eol.length * 2;
    const next = splitBudget(Math.max(0, budget - overhead), total);
    if (next.head === head && next.tail === tail) break;
    head = next.head;
    tail = next.tail;
  }

  const middleStart = head;
  const middleEnd = total - tail;
  if (middleEnd <= middleStart) return undefined;

  // 按最终头尾重算一次，保证标记里的省略字数与真正被砍掉的中段一致。
  const marker = renderMarker(template, middleEnd - middleStart);
  const errorLines = collectErrorLines(text.slice(middleStart, middleEnd), errorCap);
  const parts = [text.slice(0, middleStart), marker];
  if (errorLines.length > 0) parts.push(errorLines.join(eol));
  if (tail > 0) parts.push(text.slice(middleEnd));
  return parts.join(eol);
}

/**
 * 判断一段文本是不是「可解析的 JSON 文档」（trim 后以 `{` / `[` 开头且 parse 成功）。
 * 这条判据的意义：可解析的 JSON 一旦被砍中段就永久不可解析，模型后续每次读取都会
 * 失败，所以这类文本直接放过（见文件头红线 1）。
 */
function isParsableJson(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 给一段工具输出加体积上限。
 *
 * - 非字符串、空串、长度未超过预算：原样返回（同一引用，便于调用方判断未改动）；
 * - 合法 JSON：原样返回，不截断（GT-18「JSON 必须保持可解析」）；
 * - 超预算的普通文本：保留头部（60%）与尾部（40%，至少 400 字符），中段换成一行
 *   marker，marker 后附上从中段里挑回的错误 / 结论行（至多 20 行、至多预算的 10%）；
 * - 任何情况下结果都严格短于原文；对已截断的结果再调用不会产生第二个 marker。
 *
 * 预算的下限是 marker 本身的长度：若调用方把 `budgetChars` 压到比 marker 还小，
 * 结果会超过该预算（marker 与尾部下限不可再压），但仍然严格短于原文，且依然幂等。
 *
 * @param text - 待加预算的工具输出文本。
 * @param options - `budgetChars` 覆盖预算；`markerTemplate` 覆盖省略标记（用
 *   `{elided}` 占位被省略的字符数，缺占位符时会自动补一段计数）。
 * @returns 加预算后的文本；不需要或无法压缩时返回原值。
 */
export function budgetToolOutput(text, options) {
  if (typeof text !== 'string' || text.length === 0) return text;
  const budget = resolveBudget(options);
  if (text.length <= budget) return text;

  // 幂等兜底：已带本模块 marker 的文本不再二次截断。
  // 主机制是「结果长度落进预算 → 上面那行早退」，这条只在自定义模板把预算压到
  // 极小、或外部拼接的文本里已含 marker 时起保险作用。
  const template = resolveTemplate(options);
  if (markerPattern(template).test(text)) return text;

  // JSON 不截断：宁可超预算，也不交出 parse 不了的 JSON。
  if (isParsableJson(text)) return text;

  const budgeted = truncateMiddle(text, budget, template);
  // 恒短：没有真正变短（极端小预算、中段太短等）就保留原文。
  if (budgeted === undefined || budgeted.length >= text.length) return text;
  return budgeted;
}

/**
 * 给一条 content 数组里的文本块加体积预算。
 *
 * 只改 `type === 'text'` 且 `text` 是字符串的块，块上的其他字段原样保留；
 * 非 text 块（图片等）与整段无变化时返回**原数组引用**，让调用方可以据此判断
 * 是否改动（与 output-slim.js 的 slimContentBlocks 同一语义）。
 *
 * @param blocks - 工具结果的内容块；非数组原样返回。
 * @param options - 透传给 {@link budgetToolOutput}。
 * @returns 加预算后的数组，或未发生变化时的原数组。
 */
export function budgetContentBlocks(blocks, options) {
  if (!Array.isArray(blocks)) return blocks;
  let changed = false;
  const next = blocks.map((block) => {
    if (block === null || typeof block !== 'object') return block;
    if (block.type !== 'text' || typeof block.text !== 'string') return block;
    const budgeted = budgetToolOutput(block.text, options);
    if (budgeted === block.text) return block;
    changed = true;
    return { ...block, text: budgeted };
  });
  return changed ? next : blocks;
}
