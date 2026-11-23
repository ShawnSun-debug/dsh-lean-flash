# Issue tracker: GitHub

本仓库的 issue 与 spec 都放在 GitHub Issues。所有操作走 `gh` CLI。

## 约定

- **新建**：`gh issue create --title "..." --body "..."`（多行正文用 heredoc）
- **读取**：`gh issue view <n> --json number,title,body,labels,comments`
- **列出**：`gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`
- **评论**：`gh issue comment <n> --body "..."`
- **加/删标签**：`gh issue edit <n> --add-label "..."` / `--remove-label "..."`
- **关闭**：先 `gh issue comment <n> --body "..."` 写说明，再 `gh issue close <n>`

### 子 issue 与阻塞

- **子 issue**：`gh issue create --parent <parent> ...`，或 `gh issue edit <parent> --add-sub-issue <child>`（gh 2.94+）。旧版：`gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`。用不了子 issue 时，子 issue 正文开头写 `Part of #<parent>`。
- **阻塞**：用 GitHub 原生 issue dependency（UI 可见）。`gh issue create --blocked-by <n>,<n> ...` 或 `gh issue edit <child> --add-blocked-by <blocker>`（gh 2.94+）。旧版：`gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`，db-id 取 `gh api repos/<owner>/<repo>/issues/<n> --jq .id`。功能不可用时退化为正文开头写 `Blocked by: #<n>, #<n>`；所有阻塞者关闭才算解锁。
- **数未关闭阻塞者**：`gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by`（0 即可开工）。用 `gh issue view <n> --json blockedBy` 时要过滤 `select(.state == "OPEN")`，否则会把已关闭的算进去。

## 安全边界

- 仓库由 `git remote -v` 推断；在克隆目录内运行 `gh` 会自动取。
- issue 只写进用户自己的仓库，不要写进 `mattpocock/skills`。
- fork 里 `gh` 可能默认指向 upstream，首次 `gh issue create` 前先 `gh repo view --json nameWithOwner` 核对。

## PR 作为分诊入口

**PR 作为请求入口：否。**（`/triage` 读这个开关；把外部 PR 当功能请求处理时改成 `yes`。）

设为 `yes` 时 PR 走同一套标签与状态机：`gh pr view <n> --comments`、`gh pr diff <n>`、`gh pr comment`、`gh pr edit --add-label`、`gh pr close`。GitHub 的 issue 与 PR 共用编号空间，裸 `#42` 先用 `gh pr view 42`、回落 `gh issue view 42`。

## 技能措辞对照

- "publish to the issue tracker" → 建一个 GitHub issue。
- "fetch the relevant ticket" → 按上面 **读取** 取。

## 寻路（wayfinder）操作

**地图**：单个 issue，带 `wayfinder:map` 标签，正文存 Notes / Decisions-so-far / Fog。
**子票**：作为地图的子 issue 挂上，带 `wayfinder:<type>` 标签（`research` / `prototype` / `grilling` / `task`）；认领时 assign 给开工人。

- **前沿查询**：列出地图下未关闭的子票，丢掉有未关闭阻塞者或已有 assignee 的，按地图顺序取第一个。
- **认领**：`gh issue edit <n> --add-assignee @me`（会话的第一次写操作）。
- **解决**：`gh issue comment <n> --body "<答案>"` → `gh issue close <n>` → 把上下文指针（gist + 链接）追加到地图的 Decisions-so-far。
