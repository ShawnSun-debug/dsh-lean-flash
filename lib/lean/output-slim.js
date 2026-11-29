// dsh-lean-router · lib/lean/output-slim.js —— 机制 5：工具输出的保守压缩（同步纯函数）
//
// 口径（ticket: context_output_compactor，GT-17「不改 JSON 结构」）：
//   - 只在文本超过阈值时启用，小输出一个字都不改；
//   - 普通文本：只折叠「连续 >= 3 行完全相同」的块，保留一行并紧跟一行 marker；
//   - 可 JSON.parse 的文本（code_run 的 content 恒为 JSON 文本）：绝不按行折叠顶层。
//     改为两条保持结构的压缩：
//       a) 字符串值内部做相邻重复行折叠（marker 作为字符串内容）；
//       b) 字符串数组折叠相邻相同元素——保留第一个，后面连续相同的 N 个（N >= 2）
//          替换为一个 marker 字符串，数组长度因此变短（预期行为）。
//     键与类型不变，再 JSON.stringify 输出；若 stringify 后不比原文短则返回原文；
//   - 错误 / 异常 / 失败 / 退出码 / 文件路径 / 结论行永不折叠、永不删除（两种路径同判据）；
//   - 不做结构化摘要、不改值、不重排键。
//
// 与 lib/lean/pruner.js 的关系：pruner 按头 / 中 / 尾裁掉中段（宿主 pruner 的纯函数端口），
// 本模块只做「相邻重复行」的局部折叠，判据更保守，二者互不替代。
//
// 零依赖、同步、纯函数：不读会话、不碰 Cordis 上下文，可脱离宿主单测。
// 注意：本模块只产出「模型可见文本」，值的处理在其调用方（lib/toolface/executor.js）。

/** 启用压缩的最小文本长度（严格大于该值才启用，等于阈值不启用）。 */
export const SLIM_THRESHOLD_CHARS = 2000;

/** 连续相同行达到该数量才折叠；2 行重复保持原样。 */
export const COLLAPSE_MIN_LINES = 3;

/** 单次折叠的 marker 原文（{collapsed} 为被折叠掉的行数，即 run 长度 - 1）。 */
export const COLLAPSE_MARKER = '[... {collapsed} identical lines collapsed]';

/** 压缩收益 marker 原文（{saved} 为折叠本身节省的字符数，不含本 marker）。 */
export const SAVED_MARKER = '[... output compacted: {saved} chars saved ...]';

/**
 * 受保护行的判据。任何命中一项的行都不折叠——宁可少折叠，也不把结论行吃掉。
 * 覆盖：错误 / 异常 / 失败 / 退出码（含中文口径）、结论行、文件路径。
 */
const PROTECTED_PATTERNS = [
  // 错误 / 异常 / 失败 / 致命（含 stderr、非零退出等常见措辞）
  /\b(?:error|errors|exception|exceptions|failed|failure|failures|fatal|panic|traceback|throw|throws|threw|stderr|denied|refused)\b/i,
  // 退出码 / 退出状态
  /\b(?:exit\s*(?:code|status))\b/i,
  /\b(?:exited\s+with|non-?zero)\b/i,
  // 中文口径的错误与结论
  /(?:错误|异常|失败|退出码|结论|总结|原因|无法|抛出)/,
  // 结论行：整行以结论词开头（大小写不敏感）
  /^\s*(?:summary|conclusion|result|verdict|totals?)\b/i,
  // 文件路径：盘符、UNC、POSIX 绝对路径、./ ../ 相对路径
  /(?:^|[\s"'(<[=:])(?:[A-Za-z]:[\\/]|\\\\|\/|\.{1,2}\/)/,
  // 文件路径：带已知扩展名的文件名
  /(?:^|[\s"'(<[=:])[\w.@~+-]+\.(?:[cm]?[jt]sx?|jsonc?|py|rb|go|rs|java|kt|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|ps1|cmd|bat|md|markdown|txt|log|ya?ml|toml|ini|cfg|conf|xml|html?|css|scss|sql|db|lock|env|patch|diff)\b/i,
];

/**
 * 裸大整数 token（16 位以上）：`JSON.parse` 会丢精度，遇到这类文档完全不碰，
 * 宁可放弃这次压缩也不改写用户数据。
 */
const BIG_INTEGER_TOKEN = /(?:^|[\s:,[{])-?\d{16,}(?=[\s,\]}]|$)/;

/** 解析阈值：非正数 / 非数字回落到默认值。 */
function resolveThreshold(options) {
  const value = options?.thresholdChars;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : SLIM_THRESHOLD_CHARS;
}

/** 该行是否必须原样保留。 */
export function isProtectedLine(line) {
  return typeof line === 'string' && PROTECTED_PATTERNS.some((pattern) => pattern.test(line));
}

/** 折叠结果的可读 marker。 */
function collapseMarker(collapsed) {
  return COLLAPSE_MARKER.replace('{collapsed}', String(collapsed));
}

/** 收益 marker。 */
function savedMarker(saved) {
  return SAVED_MARKER.replace('{saved}', String(saved));
}

/**
 * 按行折叠相邻重复块（不设阈值门、不加收益 marker）：普通文本与 JSON 字符串值共用。
 *
 * @param text - 待折叠文本。
 * @returns `{ eol, body, collapsedLines }`：换行风格、折叠正文、被折叠掉的总行数。
 */
function foldLines(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const kept = [];
  let collapsedLines = 0;

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    let end = index + 1;
    while (end < lines.length && lines[end] === line) end += 1;
    const runLength = end - index;
    // 受保护的行整段保留：连续相同的错误行也是每条都有信息。
    if (runLength >= COLLAPSE_MIN_LINES && !isProtectedLine(line)) {
      const collapsed = runLength - 1;
      kept.push(line);
      kept.push(collapseMarker(collapsed));
      collapsedLines += collapsed;
    } else {
      for (let offset = index; offset < end; offset += 1) kept.push(line);
    }
    index = end;
  }

  return { eol, body: kept.join(eol), collapsedLines };
}

/**
 * 折叠一段普通文本并在末尾补收益 marker；不值得改时返回原值。
 * @param text - 已确认超过阈值的文本。
 * @returns 折叠后的文本，或原值。
 */
function slimPlainText(text) {
  const folded = foldLines(text);
  if (folded.collapsedLines === 0) return text;
  const savedChars = text.length - folded.body.length;
  // 负收益（折叠 marker 比省下的内容还长）就不动原文。
  if (savedChars <= 0) return text;
  return folded.body + folded.eol + savedMarker(savedChars);
}

/**
 * 压缩 JSON 文档里的一个字符串值：只在字符串内部折叠相邻重复行。
 * 未超过阈值的字符串（短值）不碰。
 */
function slimJsonString(value, threshold) {
  if (value.length <= threshold) return value;
  const folded = foldLines(value);
  if (folded.collapsedLines === 0) return value;
  const savedChars = value.length - folded.body.length;
  if (savedChars <= 0) return value;
  return folded.body + folded.eol + savedMarker(savedChars);
}

/**
 * 折叠字符串数组里相邻相同的元素：保留第一个，后面连续相同的 N 个（N >= 2）
 * 替换成一个 marker 字符串。错误 / 路径 / 结论行元素永不折叠。
 * 非字符串元素不参与折叠（类型与顺序都保持）。
 *
 * @param items - 已递归处理过的数组元素。
 * @returns `{ items, collapsed }`：折叠后的数组与被折叠掉的元素总数。
 */
function foldStringRuns(items) {
  const kept = [];
  let collapsed = 0;
  for (let index = 0; index < items.length;) {
    const item = items[index];
    let end = index + 1;
    if (typeof item === 'string') {
      while (end < items.length && items[end] === item) end += 1;
    }
    const runLength = end - index;
    // 保留首个，其余至少 2 个才折叠（单个 marker 才比被折叠的元素更短）。
    if (typeof item === 'string' && runLength >= COLLAPSE_MIN_LINES && !isProtectedLine(item)) {
      kept.push(item);
      kept.push(collapseMarker(runLength - 1));
      collapsed += runLength - 1;
    } else {
      for (let offset = index; offset < end; offset += 1) kept.push(items[offset]);
    }
    index = end;
  }
  return { items: kept, collapsed };
}

/**
 * 递归压缩 JSON 值：字符串值内部折叠，字符串数组折叠相邻相同元素；键与类型不变。
 * 数组长度可能变短（只在字符串数组的重复段上），这是预期行为。
 * @returns `{ value, changed }`；`changed` 为 false 时 `value` 与入参结构等价。
 */
function compactJsonStrings(node, threshold) {
  let changed = false;
  const walk = (current) => {
    if (typeof current === 'string') {
      const slimmed = slimJsonString(current, threshold);
      if (slimmed === current) return current;
      changed = true;
      return slimmed;
    }
    if (Array.isArray(current)) {
      const mapped = current.map(walk);
      const folded = foldStringRuns(mapped);
      if (folded.collapsed > 0) changed = true;
      return folded.collapsed > 0 ? folded.items : mapped;
    }
    if (current !== null && typeof current === 'object') {
      // Object.fromEntries 走 CreateDataProperty，`__proto__` 这类键不会被改写。
      return Object.fromEntries(Object.entries(current).map(([key, child]) => [key, walk(child)]));
    }
    return current;
  };
  const value = walk(node);
  return { value, changed };
}

/**
 * JSON 文档路径：只压缩字符串值内部，结构不动。
 *
 * @param text - 已确认超过阈值的文本。
 * @param threshold - 单字符串值启用折叠的长度阈值。
 * @returns 压缩后的 JSON 文本；不是 JSON、无可压缩字符串、或 stringify 后不更短时返回原文。
 */
function slimJsonDocument(text, threshold) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined;
  if (BIG_INTEGER_TOKEN.test(text)) return text;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== 'object') return undefined;
  const { value, changed } = compactJsonStrings(parsed, threshold);
  if (!changed) return text;
  // 与 code_run 的 renderJson 同形（2 空格缩进），保证模型读到的排版一致。
  const rendered = JSON.stringify(value, null, 2);
  return rendered.length < text.length ? rendered : text;
}

/**
 * 保守压缩一段模型可见文本。
 *
 * - 非字符串或空串：原样返回；
 * - 未超过阈值：原样返回；
 * - JSON 文本：递归压缩字符串值内部，并折叠字符串数组里相邻相同的元素（数组长度可变短），
 *   键与类型不变；不短则原样返回；
 * - 普通文本：行级折叠相邻重复块，受保护行不折叠。
 *
 * @param text - 待压缩文本。
 * @param options - `thresholdChars` 覆盖阈值（仅供测试 / 预检）。
 * @returns 压缩后的文本；任何情况下都不比原文长（JSON 路径保证），不需要压缩时返回原值。
 */
export function slimToolOutput(text, options) {
  if (typeof text !== 'string' || text.length === 0) return text;
  const threshold = resolveThreshold(options);
  if (text.length <= threshold) return text;

  const json = slimJsonDocument(text, threshold);
  if (json !== undefined) return json;

  return slimPlainText(text);
}

/**
 * 压缩一条 content 数组里的文本块。
 *
 * 只改 `type === 'text'` 且 `text` 是字符串的块，块上的其他字段原样保留；
 * 非 text 块（图片等）与整段无变化时返回**原数组引用**，让调用方可以据此判断是否改动。
 *
 * @param blocks - 工具结果的内容块；非数组原样返回。
 * @param options - 透传给 {@link slimToolOutput}。
 * @returns 压缩后的数组，或未发生变化时的原数组。
 */
export function slimContentBlocks(blocks, options) {
  if (!Array.isArray(blocks)) return blocks;
  let changed = false;
  const next = blocks.map((block) => {
    if (block === null || typeof block !== 'object') return block;
    if (block.type !== 'text' || typeof block.text !== 'string') return block;
    const slimmed = slimToolOutput(block.text, options);
    if (slimmed === block.text) return block;
    changed = true;
    return { ...block, text: slimmed };
  });
  return changed ? next : blocks;
}
