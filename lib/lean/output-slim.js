// dsh-lean-router · lib/lean/output-slim.js —— 机制 5：工具输出的保守压缩（同步纯函数）
//
// 口径（ticket: context_output_compactor）：
//   - 只在文本超过阈值时启用，小输出一个字都不改；
//   - 只折叠「连续 >= 3 行完全相同」的块，保留一行并紧跟一行 marker；
//   - 错误 / 异常 / 失败 / 退出码 / 文件路径 / 结论行永不折叠、永不删除；
//   - 不做结构化摘要、不改 JSON、不重排，折叠后末尾补一行说明节省了多少字符。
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

/** 解析阈值：非正数 / 非数字回落到默认值。 */
function resolveThreshold(options) {
  const value = options?.thresholdChars;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : SLIM_THRESHOLD_CHARS;
}

/** 该行是否必须原样保留。 */
export function isProtectedLine(line) {
  return typeof line === 'string' && PROTECTED_PATTERNS.some((pattern) => pattern.test(line));
}

/**
 * 保守压缩一段模型可见文本。
 *
 * @param text - 待压缩文本；非字符串或空串原样返回。
 * @param options - `thresholdChars` 覆盖阈值（仅供测试 / 预检）。
 * @returns 压缩后的文本；未超过阈值、没有可折叠的块、或折叠是负收益时原样返回原值。
 */
export function slimToolOutput(text, options) {
  if (typeof text !== 'string' || text.length === 0) return text;
  if (text.length <= resolveThreshold(options)) return text;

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
      kept.push(COLLAPSE_MARKER.replace('{collapsed}', String(collapsed)));
      collapsedLines += collapsed;
    } else {
      for (let offset = index; offset < end; offset += 1) kept.push(line);
    }
    index = end;
  }

  if (collapsedLines === 0) return text;

  const body = kept.join(eol);
  const savedChars = text.length - body.length;
  // 负收益（折叠 marker 比省下的内容还长）就不动原文。
  if (savedChars <= 0) return text;
  return body + eol + SAVED_MARKER.replace('{saved}', String(savedChars));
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
