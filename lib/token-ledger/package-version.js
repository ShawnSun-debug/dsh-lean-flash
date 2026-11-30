// dsh-lean-router · lib/token-ledger/package-version.js —— 包版本定位（usage-ledger 与 live 共用）
//
// 两个模块都需要「当前包版本」：usage-ledger 用它做 byVersion 的分组兜底，
// live.js 用它给每条新记录打 version（让「记录自带 version、缺省回退包版本」在真实运行时成立）。
// 之所以抽成独立模块而不是让 live.js 反向 import usage-ledger：usage-ledger 已 import
// live.js，反向 import 会形成循环依赖，ESM 求值顺序不该被赌。
// 失败路径只回退 "unknown"，绝不抛 —— 采集链路不得因读版本中断。
import { createRequire } from 'node:module';

// 版本号定位候选（相对本文件）：源码布局 lib/token-ledger/ → 包根、打包后 dist/ → 包根、与包根同层。
// 源码 lib/lean/ 与 lib/token-ledger/ 到包根的相对距离相同，故两处候选一致。
const VERSION_CANDIDATES = ['../../package.json', '../package.json', './package.json'];
export const UNKNOWN_VERSION = 'unknown';

/**
 * 读本包 package.json 的 version。
 * 用 createRequire(import.meta.url) 从本文件定位，按「远近」依次试 VERSION_CANDIDATES ——
 * 无论源码还是打包形态，只要包根还在就一定能命中；全部失败回退 "unknown"。
 */
export function readPackageVersion() {
  let requireFromHere = null;
  try {
    requireFromHere = createRequire(import.meta.url);
  } catch {
    return UNKNOWN_VERSION;
  }
  for (const candidate of VERSION_CANDIDATES) {
    try {
      const parsed = requireFromHere(candidate);
      const version = parsed && typeof parsed.version === 'string' ? parsed.version.trim() : '';
      if (version.length > 0) return version;
    } catch {
      // 该候选路径不存在（或不可解析）就试下一个，全部落空时回退 unknown。
    }
  }
  return UNKNOWN_VERSION;
}

let cachedPackageVersion = null;

/** 当前包版本；进程内只读一次（读失败也缓存，避免每次写盘重试）。 */
export function packageVersion() {
  if (cachedPackageVersion === null) cachedPackageVersion = readPackageVersion();
  return cachedPackageVersion;
}
