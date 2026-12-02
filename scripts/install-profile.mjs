// dsh-lean-flash - 把指定版本装进 desktop profile 的 node_modules，并同步 profile 清单版本号。
//
// 为什么必须用这个脚本而不是手工替换：
//   profile 的 package.json 一旦带 UTF-8 BOM，内核 JSON.parse 会抛
//   `Unexpected token '', "{ "depe"... is not valid JSON`，桌面配置档加载失败，
//   所有会话起不来。PowerShell 5.1 的 Set-Content/Out-File -Encoding utf8 会写 BOM。
//   本脚本一律用 writeFileSync 写 UTF-8（无 BOM），并在写完后自检。
//
// 用法：node scripts/install-profile.mjs <version> [--profile <dir>] [--registry <url>]
import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PKG = "dsh-lean-flash";
const DEFAULT_PROFILE = "C:\\Users\\charl\\.dsh\\profiles\\desktop";
const DEFAULT_REGISTRY = "https://registry.npmjs.org";

function parseArgs(argv) {
  const options = { version: undefined, profile: DEFAULT_PROFILE, registry: DEFAULT_REGISTRY };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--profile") options.profile = argv[++i];
    else if (arg === "--registry") options.registry = argv[++i];
    else if (!arg.startsWith("--") && options.version === undefined) options.version = arg;
  }
  return options;
}

function fail(message) {
  console.error("[install-profile] 失败：" + message);
  process.exit(1);
}

function tarCommand() {
  // Windows 上 GNU tar 会解析到 MSYS 版并对 C:\ 路径报错，必须用系统自带 bsdtar。
  if (process.platform === "win32") {
    const bsdtar = "C:\\Windows\\System32\\tar.exe";
    if (existsSync(bsdtar)) return bsdtar;
  }
  return "tar";
}

function assertNoBom(file, label) {
  const buf = readFileSync(file);
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    fail(label + " 含 UTF-8 BOM（会被内核 JSON.parse 拒绝）：" + file);
  }
  return buf;
}

function readJson(file, label) {
  const buf = assertNoBom(file, label);
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch (error) {
    fail(label + " 不是合法 JSON：" + file + " :: " + error.message);
  }
}

const options = parseArgs(process.argv.slice(2));
if (options.version === undefined) fail("缺少版本号。用法：node scripts/install-profile.mjs <version>");

const { version, profile, registry } = options;
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) fail("版本号不合法：" + version);
if (!existsSync(join(profile, "package.json"))) fail("profile 不存在：" + profile);

// 1) 拉包到临时目录并解压
const stage = mkdtempSync(join(tmpdir(), "dsh-lean-flash-install-"));
try {
  // npm 在 Windows 上是 .cmd，Node 无法直接 spawn（EINVAL）；用拼接字符串的 execSync 绕开，
  // 同时避免 execFileSync + shell:true + 数组参数触发的 DEP0190 警告。
  execSync(["npm", "pack", PKG + "@" + version, "--registry", registry, "--silent"].join(" "), {
    cwd: stage,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const tarball = readdirSync(stage).find((name) => name.endsWith(".tgz"));
  if (tarball === undefined) fail("npm pack 没有产出 tarball");
  execFileSync(tarCommand(), ["-xzf", join(stage, tarball), "-C", stage], { stdio: "inherit" });

  const source = join(stage, "package");
  if (!existsSync(join(source, "package.json"))) fail("tarball 解压后缺少 package/package.json");
  const packed = readJson(join(source, "package.json"), "打包内的 package.json");
  if (packed.name !== PKG || packed.version !== version) {
    fail("tarball 内容不符：" + packed.name + "@" + packed.version);
  }

  // 2) 替换 node_modules 里的包目录
  const target = join(profile, "node_modules", PKG);
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });

  // 3) 同步 profile 清单版本号（Node 写 UTF-8，永不产生 BOM）
  const manifestPath = join(profile, "package.json");
  const manifest = readJson(manifestPath, "profile 的 package.json");
  manifest.dependencies = { ...(manifest.dependencies ?? {}), [PKG]: version };

  // 宿主只加载 dsh.profile.bundles 里列出的包；不把它加进去，包装了也不会生效
  // （改名后旧名仍留在列表里时，会表现为 "Unknown agent preset"）。
  const profileCfg = (manifest.dsh ??= {}).profile ??= {};
  const previous = Array.isArray(profileCfg.bundles) ? profileCfg.bundles : [];
  // 历史遗留的同类包名（改名前的 dsh-lean-router 等）会让宿主去加载一个已删除的包，
  // 表现为 "Unknown agent preset"；这里只清掉同前缀、且不是当前包的条目。
  const stale = previous.filter((b) => /^dsh-lean-(router|flash)$/.test(b) && b !== PKG);
  const bundles = previous.filter((b) => !stale.includes(b));
  if (bundles.length !== previous.length) {
    console.log("[install-profile] 已移除失效 bundle：" + stale.join(", "));
  }
  if (!bundles.includes(PKG)) {
    bundles.push(PKG);
    console.log("[install-profile] 已把 " + PKG + " 加入 dsh.profile.bundles");
  }
  profileCfg.bundles = bundles;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // 4) 自检：无 BOM、可解析、版本一致、插件文件存在
  const written = readFileSync(manifestPath);
  if (written[0] === 0xef && written[1] === 0xbb && written[2] === 0xbf) fail("写回后仍含 BOM");
  const reloaded = JSON.parse(written.toString("utf8"));
  if (reloaded.dependencies?.[PKG] !== version) fail("写回后清单版本不一致");
  const installed = readJson(join(target, "package.json"), "已安装的 package.json");
  if (installed.version !== version) fail("node_modules 内版本不一致：" + installed.version);
  if (!existsSync(join(target, "lib", "lean", "usage-ledger.js"))) fail("安装结果缺少 lib/lean/usage-ledger.js");

  console.log("[install-profile] 完成：" + PKG + "@" + version + " -> " + target);
  console.log("[install-profile] 清单 " + manifestPath + " 无 BOM、可解析、版本一致");
  console.log("[install-profile] 下一步：完全退出并重启 DSH，然后在宿主运行时不要替换这些文件（热重载会重读缓存）。");
} catch (error) {
  // 拉包失败（版本还没在 registry 上可见、网络中断等）时给一句人话，
  // 而不是把 child_process 的原始错误对象整个倾倒出来。
  fail('安装失败：' + (error?.message ?? String(error)).split('\n')[0]);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
