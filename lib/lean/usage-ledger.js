// dsh-lean-router · lib/lean/usage-ledger.js —— 加料件 · live Usage 账本挂载点
//
// 背景：lib/token-ledger/live.js 的 createLiveUsageAdapter 已能订阅 session/event、只收
// 带 usage 的 assistant/message 并按 session/turn/step/seq 去重落账，但此前没有任何地方
// 调用它，运行时完全不采集。本模块把它挂到宿主 preset：
//   1. 创建 live adapter（订阅失败由适配器自己 warn 降级，绝不抛）；
//   2. 注册斜杠命令 token-report（[session|all|json]），读账本 + createTokenReport 生成报告；
//      json 口径直接回放落盘快照，人和代理读到同一份数据；
//   3. 每真正记录一条 usage 就把「totals + 各会话聚合」原子写进
//      <DSH_HOME>/storages/lean-router/token-report.json（config.snapshotPath 可改路径，
//      config.snapshot === false 可关），写失败只 warn 一次，绝不影响采集与命令；
//   4. 宿主 dispose 时卸载适配器与订阅，重复卸载幂等；
//   5. recent/byVersion 跨进程延续：首次写快照前把磁盘已有快照读作基线 —— recent 作为环形初值、
//      非当前版本的 byVersion 聚合逐字保留，当前版本条目一律由本进程内存重算后覆盖。
//      损坏文件只 warn 一次并从空基线开始，绝不阻断采集。
// 与 live.js 同口径：所有失败路径只 warn 不抛 —— 账本采集不得破坏宿主。
// 数据同源：报告字段 = lib/token-ledger/index.js 的 createTokenReport
// （usage.prompt = input + cacheRead + cacheWrite，五项分项由 normalizeUsage 补零）。
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { createTokenReport } from '../token-ledger/index.js';
import { createLiveUsageAdapter } from '../token-ledger/live.js';
import { packageVersion } from '../token-ledger/package-version.js';

export const name = 'lean-usage-ledger';

// cordis 4 的注入声明：未声明的服务属性在 apply 里读取会抛
// `cannot get property "commands" without inject`，宿主创建会话即失败
// （agent-preset/invalid）。声明后 cordis 会等 commands 就绪再加载本插件，
// 命令缝不存在时插件只是不挂载，绝不打断宿主启动。
export const inject = ['commands'];

const TAG = '[lean-usage-ledger]';
const COMMAND_NAME = 'token-report';
const SCOPES = ['session', 'all', 'json'];
// 会话跟踪只服务于 /token-report all，上限与 delivery-gate 的 SESSION_CAP 同量级。
const SESSION_CAP = 200;
// 逐轮明细的环形缓冲上限：新记录追加在尾部，超限丢最旧。
// 实测（200 条明细 + 4 个会话聚合，pretty-print 2 空格）：快照 57KB，单次原子写中位 2.4ms（10 次取中位），
// 远低于 50ms 的可感知阈值，故沿用「每记录一次写盘」的现有策略，不引入节流。
export const RECENT_CAP = 200;
// recent.session 的截断长度：保留可辨认前缀，不把完整会话 id 写进每一条明细。
const RECENT_SESSION_MAX = 24;
const EMPTY_HINT = '尚未采集到 usage，可能本会话还没有 assistant/message 事件';
const SNAPSHOT_SUBDIR = ['storages', 'lean-router'];
const SNAPSHOT_FILE = 'token-report.json';
const SNAPSHOT_TMP_SUFFIX = '.tmp';
// usage 分项 → 快照字段；prompt 恒为 input + cacheRead + cacheWrite（与 createTokenReport 同口径）。
const SNAPSHOT_FIELDS = [
  ['input', 'inputTokens'],
  ['cacheRead', 'cacheReadTokens'],
  ['cacheWrite', 'cacheWriteTokens'],
  ['output', 'outputTokens'],
  ['reasoning', 'reasoningTokens'],
];
// 写盘/读盘失败的告警按「用途 + 路径」模块级去重：一个坏路径只响一次，绝不随事件刷屏。
const warnedSnapshotFailures = new Set();

function toNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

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

/** 同一条失败只 warn 一次（模块级去重）。 */
function warnSnapshotOnce(ctx, key, message) {
  if (warnedSnapshotFailures.has(key)) return;
  warnedSnapshotFailures.add(key);
  warn(ctx, message);
}

/** 固定容量环形缓冲：size 为有效条数，next 指向下一次写入的槽位（也是最旧条目的槽位）。 */
function createRecentRing(capacity = RECENT_CAP) {
  return { size: 0, next: 0, slots: new Array(capacity) };
}

/**
 * 追加一条明细：写满后从 next（最旧）处覆盖，因此条数恒为上限、最旧记录被丢弃。
 * 这就是「超过 RECENT_CAP 丢最旧」的唯一实现点。
 */
function pushRecentRing(ring, entry) {
  const capacity = ring.slots.length;
  if (capacity === 0) return;
  ring.slots[ring.next] = entry;
  ring.next = (ring.next + 1) % capacity;
  if (ring.size < capacity) ring.size += 1;
}

/** 按「最旧 → 最新」的顺序取出环形缓冲内容。 */
function drainRecentRing(ring) {
  const capacity = ring.slots.length;
  const out = [];
  const start = ring.size < capacity ? 0 : ring.next;
  for (let i = 0; i < ring.size; i += 1) out.push(ring.slots[(start + i) % capacity]);
  return out;
}

/** 毫秒时间戳 → ISO；非法/非正数返回 null，由调用方决定兜底值。 */
function isoFromMs(value) {
  const ms = toNumber(value);
  if (ms <= 0) return null;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) && date.getTime() > 0 ? date.toISOString() : null;
}

const VERSION_FIELDS = ['input', 'cacheRead', 'cacheWrite', 'output', 'reasoning'];

function emptyVersionStats() {
  return {
    records: 0,
    prompt: 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
    avgPrompt: 0,
    firstAt: '',
    lastAt: '',
  };
}

/** 明细与版本聚合共用的时间序：atMs 优先，缺 atMs 时退回 turn/step/seq。 */
function compareRecordTime(left, right) {
  const leftMs = toNumber(left.atMs);
  const rightMs = toNumber(right.atMs);
  if (leftMs !== rightMs) return leftMs - rightMs;
  return compareRecords(left, right);
}

/** 记录自带的 version 优先（便于重放/测试），否则用当前包版本。 */
function versionOf(record, fallbackVersion) {
  const own = record && typeof record.version === 'string' ? record.version.trim() : '';
  return own.length > 0 ? own : fallbackVersion;
}

/**
 * 一条 Usage Record → recent 明细。缺字段一律补 0，绝不写 undefined；
 * `at` 缺 atMs 时用快照 updatedAt 兜底，保证该字段恒为 ISO 字符串。
 */
function recentEntryOf(record, fallbackVersion, fallbackAt) {
  const source = record && typeof record === 'object' ? record : {};
  const usage = source.usage && typeof source.usage === 'object' ? source.usage : {};
  const sessionId = typeof source.sessionId === 'string' ? source.sessionId : '';
  const entry = {
    at: isoFromMs(source.atMs) ?? fallbackAt,
    session: sessionId.slice(0, RECENT_SESSION_MAX),
    turn: toNumber(source.turn),
    step: toNumber(source.step),
    prompt: 0,
    input: toNumber(usage.inputTokens),
    cacheRead: toNumber(usage.cacheReadTokens),
    cacheWrite: toNumber(usage.cacheWriteTokens),
    output: toNumber(usage.outputTokens),
    reasoning: toNumber(usage.reasoningTokens),
    version: versionOf(source, fallbackVersion),
  };
  entry.prompt = entry.input + entry.cacheRead + entry.cacheWrite;
  return entry;
}

/**
 * 由一批 Usage Record 生成快照的两个新字段：
 *   - `recent`：逐轮明细，环形缓冲上限 RECENT_CAP（超限丢最旧，按时间序追加在尾部）；
 *   - `byVersion`：按版本聚合的 records/分项/avgPrompt/firstAt/lastAt。
 * 纯函数、不抛（输入非数组按空处理），失败只可能来自调用方 IO。
 */
export function buildRecentAndByVersion(records, options = {}) {
  const settings = options && typeof options === 'object' ? options : {};
  const fallbackAt = typeof settings.updatedAt === 'string' && settings.updatedAt.length > 0
    ? settings.updatedAt
    : new Date().toISOString();
  const rawVersion = typeof settings.version === 'string' ? settings.version.trim() : '';
  const fallbackVersion = rawVersion.length > 0 ? rawVersion : packageVersion();
  const source = Array.isArray(records) ? records : [];
  const ordered = source
    .filter((record) => record && typeof record === 'object')
    .slice()
    .sort(compareRecordTime);

  const ring = createRecentRing(RECENT_CAP);
  const byVersion = {};
  const bounds = new Map();
  for (const record of ordered) {
    const entry = recentEntryOf(record, fallbackVersion, fallbackAt);
    pushRecentRing(ring, entry);
    if (!Object.prototype.hasOwnProperty.call(byVersion, entry.version)) {
      byVersion[entry.version] = emptyVersionStats();
    }
    const stats = byVersion[entry.version];
    stats.records += 1;
    for (const key of VERSION_FIELDS) stats[key] += entry[key];
    const ms = toNumber(record.atMs) > 0 ? toNumber(record.atMs) : Date.parse(entry.at);
    const bound = bounds.get(entry.version) ?? { firstMs: Infinity, lastMs: -Infinity };
    if (Number.isFinite(ms)) {
      if (ms < bound.firstMs) bound.firstMs = ms;
      if (ms > bound.lastMs) bound.lastMs = ms;
    }
    bounds.set(entry.version, bound);
  }

  for (const [version, stats] of Object.entries(byVersion)) {
    stats.prompt = stats.input + stats.cacheRead + stats.cacheWrite;
    stats.avgPrompt = stats.records > 0 ? Math.round(stats.prompt / stats.records) : 0;
    const bound = bounds.get(version) ?? { firstMs: Infinity, lastMs: -Infinity };
    stats.firstAt = isoFromMs(bound.firstMs) ?? '';
    stats.lastAt = isoFromMs(bound.lastMs) ?? '';
  }

  return { recent: drainRecentRing(ring), byVersion };
}

/**
 * 磁盘快照基线的 recent 去重键：同一事件跨重启（如 hydrate 重放）会得到同一个键。
 * version 故意不入键 —— 升级后重放的同一条事件只差 version，仍应视为同一条。
 */
function recentBaselineKey(entry) {
  if (!entry || typeof entry !== 'object') return '';
  return JSON.stringify([
    entry.at,
    entry.session,
    entry.turn,
    entry.step,
    entry.prompt,
    entry.input,
    entry.cacheRead,
    entry.cacheWrite,
    entry.output,
    entry.reasoning,
  ]);
}

/** 空基线：文件不存在、损坏、结构不符时都用它，保证合并逻辑无需判空。 */
function emptySnapshotBaseline() {
  return { recent: [], byVersion: {} };
}

/**
 * 解析磁盘快照里「可延续的部分」：recent 与 byVersion。
 * 非法 JSON 直接抛给调用方（由它 warn 一次并降级为空基线）；根不是对象同样抛。
 * 老版本快照（两个字段都缺）返回空基线并标记 usable=false —— 这不是错误，
 * 只是没有可延续的内容，调用方据此提示一次后照常采集。
 */
export function parseSnapshotBaseline(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('snapshot root is not an object');
  }
  const hasRecent = Object.prototype.hasOwnProperty.call(parsed, 'recent');
  const hasByVersion = Object.prototype.hasOwnProperty.call(parsed, 'byVersion');
  const recent = Array.isArray(parsed.recent)
    ? parsed.recent.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
    : [];
  const byVersion = {};
  if (parsed.byVersion && typeof parsed.byVersion === 'object' && !Array.isArray(parsed.byVersion)) {
    for (const [version, stats] of Object.entries(parsed.byVersion)) {
      if (version.length === 0 || !stats || typeof stats !== 'object' || Array.isArray(stats)) continue;
      byVersion[version] = stats; // 原样保留：字段值逐字取磁盘内容，不做重算
    }
  }
  return {
    recent: recent.slice(Math.max(0, recent.length - RECENT_CAP)),
    byVersion,
    usable: hasRecent || hasByVersion,
  };
}

/**
 * 把「磁盘基线」与「本进程内存重算」合成快照 extras。
 * 不重复计数的不变式：byVersion 里非当前版本的条目只来自磁盘基线（逐字保留），
 * 当前版本条目只由本进程内存重算出的值覆盖 —— 两个来源互斥，同一条记录不可能两边都算。
 * recent 里本进程条目优先，基线中同键的旧条目被丢弃（重放不会让明细膨胀），总数恒 ≤ RECENT_CAP。
 */
export function mergeSnapshotExtras(baseline, extras, currentVersion) {
  const base = baseline && typeof baseline === 'object' ? baseline : emptySnapshotBaseline();
  const memory = extras && typeof extras === 'object' ? extras : {};
  const memoryRecent = Array.isArray(memory.recent) ? memory.recent : [];
  const memoryByVersion = memory.byVersion && typeof memory.byVersion === 'object' && !Array.isArray(memory.byVersion)
    ? memory.byVersion
    : {};

  const memoryKeys = new Set(memoryRecent.map(recentBaselineKey));
  const merged = [];
  for (const entry of Array.isArray(base.recent) ? base.recent : []) {
    if (memoryKeys.has(recentBaselineKey(entry))) continue; // 本进程重算的条目优先，旧文件的同一条不重复计
    merged.push(entry);
  }
  for (const entry of memoryRecent) merged.push(entry);
  const recent = merged.slice(Math.max(0, merged.length - RECENT_CAP));

  const byVersion = {};
  const baseByVersion = base.byVersion && typeof base.byVersion === 'object' && !Array.isArray(base.byVersion)
    ? base.byVersion
    : {};
  for (const [version, stats] of Object.entries(baseByVersion)) {
    if (version === currentVersion) continue; // 磁盘里「当前版本」的数字一律不采信，只认本进程内存
    byVersion[version] = stats; // 旧版本聚合原样保留
  }
  const memoryCurrent = memoryByVersion[currentVersion];
  if (memoryCurrent && typeof memoryCurrent === 'object' && !Array.isArray(memoryCurrent)) {
    byVersion[currentVersion] = memoryCurrent;
  }
  return { recent, byVersion };
}

/** <DSH_HOME>：优先环境变量，退回 ~/.dsh；两者都拿不到时用相对目录，仍不抛。 */
function dshHome() {
  const fromEnv = process.env.DSH_HOME;
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) return fromEnv.trim();
  try {
    return join(homedir(), '.dsh');
  } catch {
    return '.dsh';
  }
}

/**
 * 快照落盘路径：`config.snapshotPath`（非空字符串）优先，相对路径按 cwd 解析；
 * 否则 `<DSH_HOME>/storages/lean-router/token-report.json`。读取时取值，便于测试与配置热改。
 */
export function resolveSnapshotPath(configured) {
  if (typeof configured === 'string' && configured.trim().length > 0) {
    const raw = configured.trim();
    return isAbsolute(raw) ? raw : resolve(raw);
  }
  return join(dshHome(), ...SNAPSHOT_SUBDIR, SNAPSHOT_FILE);
}

function emptyStats() {
  return {
    records: 0,
    prompt: 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
  };
}

function compareRecords(left, right) {
  return toNumber(left.turn) - toNumber(right.turn)
    || toNumber(left.step) - toNumber(right.step)
    || toNumber(left.seq) - toNumber(right.seq);
}

/**
 * 把一个会话的记录聚合成快照里的一条 stats。
 * 键序与快照契约一致（updatedAt 由 buildSnapshotPayload 追加）；没有记录时 records 为 0。
 */
export function summarizeRecords(records) {
  const stats = emptyStats();
  let latest = null;
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== 'object') continue;
    stats.records += 1;
    const usage = record.usage && typeof record.usage === 'object' ? record.usage : {};
    for (const [key, field] of SNAPSHOT_FIELDS) stats[key] += toNumber(usage[field]);
    if (latest === null || compareRecords(record, latest) >= 0) latest = record;
  }
  stats.prompt = stats.input + stats.cacheRead + stats.cacheWrite;
  const lastTurn = latest === null ? 0 : toNumber(latest.turn);
  const lastStep = latest === null ? 0 : toNumber(latest.step);
  const lastSeq = latest === null ? 0 : toNumber(latest.seq);
  return { ...stats, lastTurn, lastStep, lastSeq };
}

/**
 * 由各会话 stats 合成快照 payload：totals 为重算值，sessions 保留每会话聚合。
 * `extras` 可选，只接受 `{ recent, byVersion }`：两者都不传时输出与旧版逐字节同形，
 * 新增字段恒追加在 totals/sessions 之后（向后兼容：老读者忽略未知键即可）。
 */
export function buildSnapshotPayload(statsById, updatedAt, extras = null) {
  const totals = emptyStats();
  const sessions = {};
  for (const [id, stats] of Object.entries(statsById ?? {})) {
    sessions[id] = { ...stats, updatedAt };
    totals.records += stats.records;
    for (const [key] of SNAPSHOT_FIELDS) totals[key] += stats[key];
  }
  totals.prompt = totals.input + totals.cacheRead + totals.cacheWrite;
  const payload = { updatedAt, totals, sessions };
  if (extras && typeof extras === 'object') {
    if (Array.isArray(extras.recent)) payload.recent = extras.recent;
    if (extras.byVersion && typeof extras.byVersion === 'object' && !Array.isArray(extras.byVersion)) {
      payload.byVersion = extras.byVersion;
    }
  }
  return payload;
}

/** 原子写：先写 <path>.tmp 再 rename 覆盖，读者不会看到半截文件。目录缺失自动创建。 */
function writeSnapshotFile(file, payload) {
  const tmp = file + SNAPSHOT_TMP_SUFFIX;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  renameSync(tmp, file);
}

/**
 * 归一化插件配置：只认 `{ enabled?, snapshot?, snapshotPath? }`，缺省全开；显式 false 才关闭。
 * 非对象 / 未知键不抛，按默认值继续（配置错误不该让宿主启动失败）。
 */
export function resolveConfig(config) {
  const source = config && typeof config === 'object' ? config : {};
  return {
    enabled: source.enabled !== false,
    snapshot: source.snapshot !== false,
    snapshotPath: resolveSnapshotPath(source.snapshotPath),
  };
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
 * 账本运行时：live adapter + 会话跟踪 + 快照落盘 + token-report handler + dispose。
 *
 * @param ctx - 插件上下文；只用 `on` 与 `logger`。缺 `on` 时适配器自身降级，本模块不抛。
 * @param config - 插件配置；这里只关心 `snapshot` / `snapshotPath`（`enabled` 由 apply 判断）。
 * @returns `{ adapter, handler, readRecords, writeSnapshot, dispose, seenSessions, snapshotPath }`。
 */
export function createUsageLedger(ctx, config) {
  const settings = resolveConfig(config);
  const snapshotPath = settings.snapshotPath;
  const snapshotEnabled = settings.snapshot;
  const seenSessions = [];
  const seen = new Set();
  let trackerOff = null;
  let disposed = false;
  // 磁盘基线（recent + 非当前版本聚合）：首次写盘前读一次并缓存。
  // 文件不存在/读失败/解析失败/结构不符都落到空基线，绝不阻断采集。
  let snapshotBaseline = null;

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

  // onRecord 只在 live.js 真正新增一条记录后回调，事件过滤口径与账本完全同源。
  const adapter = createLiveUsageAdapter(ctx, {
    onRecord: (record) => {
      writeSnapshot(record);
    },
  });

  /**
   * 读磁盘快照基线：进程内只尝试一次。为空/损坏/老格式都返回空基线，
   * 失败按「用途 + 路径」warn 一次（与 warnSnapshotOnce 同风格），绝不让写盘中断。
   */
  function loadSnapshotBaseline() {
    if (snapshotBaseline !== null) return snapshotBaseline;
    snapshotBaseline = emptySnapshotBaseline();
    let text = '';
    try {
      text = readFileSync(snapshotPath, 'utf8');
    } catch (error) {
      // 文件还没写过是最常见的正常状态，不为 ENOENT 记告警。
      if (!error || error.code !== 'ENOENT') {
        warnSnapshotOnce(
          ctx,
          'baseline:' + snapshotPath,
          'snapshot baseline read failed (' + snapshotPath + '): ' + describeError(error),
        );
      }
      return snapshotBaseline;
    }
    try {
      const parsed = parseSnapshotBaseline(text);
      snapshotBaseline = parsed;
      if (!parsed.usable) {
        warnSnapshotOnce(
          ctx,
          'baseline-shape:' + snapshotPath,
          'snapshot baseline has no recent/byVersion, starting empty (' + snapshotPath + ')',
        );
      }
    } catch (error) {
      warnSnapshotOnce(
        ctx,
        'baseline-parse:' + snapshotPath,
        'snapshot baseline unreadable, starting empty (' + snapshotPath + '): ' + describeError(error),
      );
    }
    return snapshotBaseline;
  }

  /**
   * 把账本汇总原子落盘，供代理自己读（`/token-report json` 与它同源）。
   * 只在确实记录了一条 usage 时写；失败只 warn 一次，绝不抛、不影响记录与命令。
   */
  function writeSnapshot(trigger) {
    if (!snapshotEnabled || disposed) return;
    try {
      const ids = [];
      const push = (id) => {
        if (typeof id === 'string' && id.length > 0 && !ids.includes(id)) ids.push(id);
      };
      for (const id of seenSessions) push(id);
      // 新会话的首条事件里跟踪订阅可能还没跑（适配器先订阅），显式补上触发者。
      if (trigger && typeof trigger === 'object') push(trigger.sessionId);

      const updatedAt = new Date().toISOString();
      const statsById = {};
      const allRecords = [];
      for (const id of ids) {
        let records = [];
        try {
          records = adapter.read(id, 0);
        } catch (error) {
          warn(ctx, 'snapshot read failed for session ' + id + ': ' + describeError(error));
          continue;
        }
        const stats = summarizeRecords(records);
        if (stats.records === 0) continue;
        statsById[id] = stats;
        for (const record of records) allRecords.push(record);
      }

      // 明细/版本聚合是增量能力：单独 try，失败只降级为空 extras ——
      // 老字段 totals/sessions 必须照常落盘，采集链路绝不因新逻辑中断。
      let extras = null;
      try {
        const currentVersion = packageVersion();
        const memoryExtras = buildRecentAndByVersion(allRecords, {
          version: currentVersion,
          updatedAt,
        });
        // 以磁盘基线补上「本进程看不到的」历史：旧版本聚合一字不改，recent 接在本进程明细之前；
        // 当前版本一律用 memoryExtras 覆盖，杜绝「基线 + 内存」重复计数。
        extras = mergeSnapshotExtras(loadSnapshotBaseline(), memoryExtras, currentVersion);
      } catch (error) {
        warnSnapshotOnce(
          ctx,
          'detail:' + snapshotPath,
          'token detail aggregation failed (' + snapshotPath + '): ' + describeError(error),
        );
      }

      writeSnapshotFile(snapshotPath, buildSnapshotPayload(statsById, updatedAt, extras));
    } catch (error) {
      warnSnapshotOnce(
        ctx,
        'write:' + snapshotPath,
        'snapshot write failed (' + snapshotPath + '): ' + describeError(error),
      );
    }
  }

  /** `json` 口径：回放落盘快照原文；缺失或读不出时给代理一个可解析的错误 JSON。 */
  function readSnapshotText() {
    try {
      const text = readFileSync(snapshotPath, 'utf8');
      if (typeof text === 'string' && text.trim().length > 0) return text;
    } catch (error) {
      // 文件还没写过是最常见的正常状态，不为 ENOENT 记告警。
      if (!error || error.code !== 'ENOENT') {
        warnSnapshotOnce(
          ctx,
          'read:' + snapshotPath,
          'snapshot read failed (' + snapshotPath + '): ' + describeError(error),
        );
      }
    }
    return JSON.stringify({ error: 'snapshot missing', path: snapshotPath });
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
      warn(ctx, 'unknown scope "' + raw + '"; expected session, all or json');
      return { kind: 'error', text: '/' + COMMAND_NAME + ' 未知范围 "' + raw + '"，用法：/' + COMMAND_NAME + ' [session|all|json]' };
    }
    if (scope === 'json') return { kind: 'success', text: readSnapshotText() };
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

  return { adapter, handler, readRecords, writeSnapshot, dispose, seenSessions, snapshotPath };
}

/**
 * 插件入口（形态与 lib/lean/delivery-gate.js 的 apply 一致）。
 *
 * enabled: false 时既不订阅 session/event 也不注册命令；宿主在模块加载阶段不会被猜测性采集。
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config);
  if (!resolved.enabled) return;
  const ledger = createUsageLedger(ctx, resolved);
  const context = ctx && typeof ctx === 'object' ? ctx : {};
  const commands = context.commands;

  if (commands && typeof commands.register === 'function') {
    try {
      commands.register({
        name: COMMAND_NAME,
        description: 'Report the live Usage ledger captured from assistant/message events',
        input: { hint: '[session|all|json]' },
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
  resolveSnapshotPath,
  summarizeRecords,
  buildSnapshotPayload,
  buildRecentAndByVersion,
  parseSnapshotBaseline,
  mergeSnapshotExtras,
  packageVersion,
  sessionIdOf,
  formatReport,
  createUsageLedger,
  COMMAND_NAME,
  EMPTY_HINT,
  SESSION_CAP,
  RECENT_CAP,
  TAG,
};
