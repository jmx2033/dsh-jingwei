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

## S1 中断接管（本轮锚点 2026-12-18T22:44:52+08:00）

本轮使用 st-plan-loop；原三阶段目标和门槛不变。最小增量是先修好在途 S1，不越过复审进入 S2。

1. 已完成基线接管：实际 `test/*.test.mjs` 为 114 项、111 通过、3 失败（工作台去重、全量搜索、插件旧端点数量）。旧实现者 jingwei-stage-one 已失败，不再占有文件。
2. 已完成插件端点回归：test/plugin.test.mjs 列明十个 RPC，并核对完整清理、无来源快照为空、不可核实来源拒绝、设置锁只回最小字段。`node --test --test-isolation=none test/plugin.test.mjs` 为 5/5、0 skip；保留初始化失败和审批接线检查。
3. 进行中：jingwei-s1-ui-recovery 独占 client.js/client.css 与前端测试、fixture；jingwei-s1-events-recovery 独占 runtime.js/rpc.js/journal.js 及对应测试。主会话独占 plugin 测试、文档、Git。分别修复工作台/切会话隔离和事件边界；owner 实体补 lastEvent 白名单摘要，禁止用全局 lastSeq 作为实体排序时间。
4. 待验收：合流后运行全套测试、npm run check、六场景 demo 和打包检查；独立复核后才关闭 S1。真实 React/当前 GUI、Linux/Windows 覆盖分别记录，不以 shim 或 Windows 单测替代。
5. 同步：远端实测仍为 1384c5b435298d0acec89a86182121b1521094ecab088e3e599cde46569d3162，兼容仓库与之相等；已提交的 V2 指导检查点 806e0a5 尚未同步。文档检查点可以先同步，未审实现不得混入提交。

计划复核：原步骤缺少新增端点的生命周期合同，以及列表按实体相关序号排序的数据支持；本轮补齐。尚未核实的假设是前端在当前宿主已生效和跨平台运行，不据此宣布完成。按现有裁剪快照/事件摘要接线，避免另造全局收件箱服务。

## 开发指导接入（用户本轮时间锚点 2026-12-18T16:24:56+08:00）

- 用户提供的 [技术路线图 V2](docs/jingwei-roadmap-v2.md)、[百工手册 V2](docs/jingwei-baigong-v2.md)、[41 项 Backlog](docs/jingwei-backlog.csv) 和 [原始开发设计讨论](<docs/同砚·经纬（dsh-jingwei开发设计 .txt>) 已纳入开发指导。四组下载目录/桌面与仓库副本的 SHA-256 均一致；原始材料保持不变。
- PLAN 的阶段约束已按 V2 与工单编号对齐。旧讨论用于产品方向与资源参考，V2 用于具体实施；报告的复现、建议技能、接口和工期均保留来源边界，不能当作本轮实测、已安装能力或完成结果。
- 旧 S1 实现者 `jingwei-stage-one` 中断后已由本轮两个独立写范围代理接管，见上方 S1 中断接管。设置锁最小接口、无来源快照收窄、请求去重、三类入口、切 owner 清缓存、越界游标与稀疏分页仍以实际回归和复审为准；R0 调度状态机不与在途 S1 交叉修改。
- V2 报告的 D1（投递未知释放占用）、D3（禁用角色写入意图）按 P0 优先复现；D2、D4、D5 分别纳入交付约束、Router 收尾和提交幂等验收。目前未在本轮独立复现，不记作已解决。
- 文档阅读覆盖：Backlog 1–42、百工 V2 1–330、路线图 V2 1–300、旧设计稿 1–2676；独立只读阅读代理已完整通读并返回行号核对。旧稿的 14 工作流/80～100 角色属于扩展建议，本阶段采用 V2 的六工作流/35 岗位基础，不按数量扩张替代交付验证。技能 Provider 接入方式仍需宿主能力证据后决定。
- 接入检查实测通过：四份原文摘要未变；41 个工单 ID 唯一，全部前置存在且无依赖环；PLAN/PROGRESS 引用均可达，修改无 whitespace 错误。路线图提及的 `jingwei-probes.mjs` 未在本次四份材料中，也不在 docs 下；D1～D5 后续按场景补可断言的回归，不声称已运行随附脚本。

## Next

1. 完成 S1-01～05：三个 SVG、待处理/进行中/历史、请求转计划去重、全范围检索、最小设置锁接口、可信来源与 owner 裁剪、事件水位/扫描预算/单调游标、切会话异步隔离。补桌面/手机及真实 React 证据，分别登记 shim 和宿主覆盖。
2. 主会话收取 diff 与真实命令结果；按 R0-04 补跨平台路径验证，独立复审与返修复验后才关闭 S1-06。未获得的 Linux、浏览器或宿主证据明确留缺口，不以 Windows 单测代替。
3. S1 合流后错峰处理 R0：优先复现与修复 D1/D3、未知尝试占用和恢复/迟到回执，再补 Router 工具回执、规范化提交幂等、完整服务预检与可见轮询故障。底座缺包只交维护方，独立 UI 工作可继续。
4. S2：先只读依赖图，再引入独立内容版本；修订和审批在串行写路径内检查预期版本，冻结 owner/权限/仓库，旧审批不能批准新版。S2-05 还依赖 R0-11 串行可靠性复审。
5. B1：先软件六岗位正负例与端到端样板，目录多版本、技能索引/摘要冻结、产物来源与必过检查及门禁幂等按 CSV 前置落地。内容可先准备，运行时改动错峰；B2/R1/X 保留后续规划。
6. S3：先冲突模拟与只读隔离验证，再决定是否启用两个槽位；默认仍为 1。每次写尝试 worktree 与回收演练仅在隔离证明后执行，最终继续串行也是可接受的有据结论。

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
