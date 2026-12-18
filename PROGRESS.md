# Progress

## Goal

在 `D:\dsh-plugins\dsh-jingwei` 按用户已批准的三阶段路线开发、实测、独立复审，再同步 GitHub。阶段范围和验收见 `PLAN.md`。不发布 npm 包、不修改 `dsh-session-collab`、不重启当前 DSH；父目录其他项目不属于本次提交范围。

## Done

- 已实现可恢复 DAG/Journal、只读 Router、六类工作流角色配置、owner 初审/最终审批、人工门禁、节点恢复、客户端与 RPC。当前调度仍为全局单活跃 Worker。
- 客户端支持快照角色会话跳转、失败回执行内显示、移动端进度与产物说明排版；保留键盘导航和缺少宿主能力时的说明。导航顺序为编队 30、经纬图 38、同砚 39。
- 最近基线验证：`node --test --test-isolation=none test/*.test.mjs` 109/109；`npm run check` 110 passed、0 failed、1 skipped（Playwright 未安装）；六场景 demo 退出码 0；包检查 18/18；离线打包 20 文件。清除领域测试文件末尾多余空行后，`node --test --test-isolation=none test/domain.test.mjs` 13/13，暂存区 whitespace 检查通过。
- 已有独立复核 `collab-8a41a297-2630-4c81-80f7-962fe46e44b6` 无代码阻断项，独立 109/109 测试通过。之前最终审批阶段修复也已独立复核，旧调用缺少 phase 只按 initial 处理，跨阶段 decisionId 冲突拒绝。
- 已有离线 UI fixture 验证：390×844 文档宽 390；1440×900 文档宽 1425，无横向溢出；行内错误可见，控制台零错误。fixture 使用 DOM/Hook shim，不能代替宿主 React 生命周期验证。
- 既有离线安装包 `../artifacts/jingwei-20261218/dsh-jingwei-0.1.0.tgz`：20 文件、67151 bytes，SHA256 `f3e65bca7ef8e39cfe9b674004cdf77295ed670b1814704ee383d6c6c7ca54ee`；临时目录 offline install 和入口 import 通过。
- 用户明确授权同步 GitHub。已显式提交经纬目录 39 个源码/测试/文档文件，初始本地提交 `0e9bb1f26c133031d6779e9688203a895d21f5f9`；GitHub `main` 对应提交 `97a7e05293ab8cac1b686d481b3c142230e7e0bab8ed19a58e8215424159aec3`。普通 push 成功，`ls-remote` 已核对远端等于兼容副本 HEAD。

## Next

1. 完成第一阶段代码：页签 SVG 图标、待处理收件箱、计划/Router 请求筛选和历史搜索、按需列表与事件摘要分页。实现代理 `jingwei-stage-one` 已接手代码和测试；主会话只维护文档与 Git 同步，避免重叠写入。代理不提交或推送，不修改本文件、PLAN.md 或 .st-ledger.tsv。
2. 收取实际修改与测试证据，主会话检查 diff 并运行相关回归；通过独立只读复审、修复与复验后提交/同步第一阶段检查点。不得仅因代理返回成功就跳过核对。
3. 第二阶段：依赖 DAG 可视化，初次审批前修订/版本记录；新版本重新验证并等待 owner 审批，审批后冻结。
4. 第三阶段：默认并行度 1，配置上限；并行写任务独立 worktree、重叠路径冲突检查、异常派发和恢复保护。各阶段独立审查通过后再进入下一阶段。

## Open issues

- 第一阶段尚未实现验收完成；本次 GitHub 初始同步只代表已有基线与开发路线。
- 用户已安装并展示经纬界面；后续源码变更尚未证明在当前宿主加载，不能把离线 fixture 结果说成真实宿主验证。
- 同砚打包对 `session-api.js`、`role-sessions.js` 的分发覆盖仍由底座维护方确认；本任务不修改该仓库。
- 审批 owner 绑定创建请求的主会话，没有 owner 转交或管理员接管。

## Key facts

- 当前会话目录为 `D:\dsh-plugins`，经纬项目为其下独立仓库；所有 Git 操作都显式指定经纬目录。
- Node v24.21.0。Windows 下使用 `node --test --test-isolation=none ...`，避免隔离测试子进程的既有 spawn EPERM 问题。
- 同砚 sessionApi v1 提供 roleSessions.ensure/restore 和 taskEvents.replay；delegate 透传 exec 与持久 requestId。
- `runtime.snapshot({sourceSessionId?})` 是 RPC 正式读取入口；不带来源会话的全局快照供设置锁使用。`lastSeq` 是经纬全局 journal 序号，`taskEventCursor` 是同砚全局任务事件源游标，二者不能当当前会话任务数量。
- `journal.readAfter(after, limit)` 返回 events/after/nextCursor/latestSeq/hasMore。新事件 UI 只按需请求 owner 范围的白名单摘要，不返回原始 payload；分页必须跨过其他 owner 与未关联事件并保持单调游标。

## GitHub 同步方式

- 授权 remote：`ssh://git@github.com/jmx2033/dsh-jingwei.git`，分支 main。
- 本地源仓库对象格式为 SHA-1。首次直接 push 被拒；握手追踪实测该 GitHub 仓库接收端声明 `object-format=sha256`。早期“本地是 SHA-256”的猜测被 `git rev-parse --show-object-format` 否定，没有据此修改源仓库。
- 已建立独立 bare 兼容仓库：`D:\dsh-plugins\artifacts\jingwei-github-sha256.git`，对象格式 SHA-256；原开发仓库及提交历史保留。两个仓库的提交哈希因此不同。
- 用 git fast-export/fast-import 保留文件、作者、时间和提交关系；初始完整导出内容逐字节一致，导出文件 SHA256 为 `5D2DF59ECF1B86CE2291A0EED4E72AD36F55673CB7579C10C2435C7A33C70300`，兼容仓库 `git fsck --full` 通过。
- 后续增量导出使用兼容仓库内 source.marks 作为源仓库的 import/export marks；导入使用 github.marks。先确认远端 main 等于兼容仓库 main，再导入新的已提交检查点。再次完整导出两边历史（不带 import marks）比对字节摘要，通过后执行普通 push，并用 ls-remote 核对远端。
- Windows push 使用 `GIT_SSH=C:\Windows\System32\OpenSSH\ssh.exe`；不 force push，不覆盖远端已有历史。主会话负责提交与同步，只提交明确列出的文件，不把代理正在修改的未提交代码纳入文档检查点。
