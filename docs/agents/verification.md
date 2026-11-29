# 验证与复核（verification）

## 子代理自报的数字必须复测

子代理报告的字符数、压缩率、测试数都要用**生产形状**的样本独立复测一次，再写进提交说明或对外结论。

只测"契约形状"不够：真实 `code_run` 的输出是 JSON，重复日志表现为 `logs` 字符串数组里的多个相同元素，而不是单个字符串内部的多行。用字符串内重复行去测，会得到漂亮的压缩率，却对真实输出零效果。

复测的做法：从宿主类型定义或现有实现里确认真实结构，构造同样的形状跑一遍，对比前后长度、可解析性、关键字段是否保留。

## PowerShell 会谎报退出码

原生命令只要往 stderr 写任何东西（`npm` 的 notice/progress、Node 的 `DeprecationWarning`、`git push` 的进度行），PowerShell 就会把它包成 `NativeCommandError`，工具层看到的退出码变成 1——**即使命令实际完全成功**。

判据：不要只信退出码，用能独立复核的状态判断。

- git 推送：看 `git status -sb` 还有没有 `ahead`，而不是看 `git push` 的退出码。
- npm 发布：看 `npm view <pkg>@<ver> version`，而不是看 `npm publish` 的退出码。
- 脚本内部：Windows 上避免 `execFileSync` + `shell:true` + args 数组（会触发 DEP0190 警告写 stderr），改用 `execSync` 的字符串形式。

## 用结构验证，不要用 grep 验证

`grep` 到关键词只证明这段文字在文件里存在，不证明它生效：它可能整行被注释掉、可能在错误的缩进层级、可能被后面的定义覆盖。

验证配置类文件时，解析它、取出**最终生效的那一份**、断言字段存在。补丁 YAML 的典型陷阱是同一个 `id` 有多个定义，最后写入的才生效。

`.arch/` 是架构引擎自己的 shadow Git，不要 `git add` 进去；仓库已用 `.gitignore` 忽略，克隆后它不存在，需要时重新 `arch init`。

- `activate --node X --before Y` 只加 X→Y 这一条边，上游边不会自动出现。要落在两个节点之间，同时写 `--after A --before B`。
- `activate` 之后必须 `focus --node X` 核对 `upstream_edges` 与 `downstream_edges` 都不为空，再继续。
- 已经在主干的节点没有"只改接线"的命令；绕法是 `deactivate` 再 `activate`，但 `deactivate` 会把它移进迷雾区，之后要确认状态不是 `fog`。
- `collapse` 之后用 `focus` 确认 `spec` 已更新；如果仍显示旧 spec，说明写入没生效，不要假设成功。
