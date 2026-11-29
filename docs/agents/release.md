# 发布（release）

一条命令发布：`node scripts/release.mjs <version>`。加 `--dry-run` 只跑测试与 verify，不改版本、不发布。

脚本只做机械步骤：校验 semver 与工作树、跑 `npm test` 与 `npm run verify`、改 `package.json`、提交、`npm publish --registry https://registry.npmjs.org`、轮询可见性（最长 5 分钟）、临时目录 `npm install` 验证版本。

**changelog 必须先人工写。** 脚本会检查 `docs/changelog.md` 与 `docs/changelog.en.md` 都已有 `## <version>` 标题，缺一个就中止——中英两份都要写，不要只改中文。

## 本机环境陷阱

- 默认 registry 是 `registry.npmmirror.com`，那是只读镜像。`npm whoami` 会因此返回 `ENEEDAUTH`，**不代表没登录**；用 `npm whoami --registry https://registry.npmjs.org` 复核。发布一律显式带 `--registry`。
- `npm pack --dry-run` / `npm publish` 把 notice 写到 stderr，PowerShell 会把它当错误并使退出码变成 1。用 `cmd /c "npm ... 2>&1"` 或只看 stdout 判断。
- `npm publish` 返回成功后 registry 仍要约 90 秒才可见，立刻 `npm view` 会 404。不要把 404 当发布失败。
- `npm.ps1` 在本机可能因 `npmNodeDir` 为空失败，一律用 `npm.cmd`。

## 版本号判断

新增功能发 minor，修复与内部优化发 patch；先 `npm view <pkg> version` 确认远端当前版本，避免重发已存在的号。
