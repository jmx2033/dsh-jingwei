# Progress

## 当前主线（2026-12-18）

主目标是经纬三阶段迭代。用户明确授权将当前代码及各阶段通过验收与独立复核的检查点推送到 `ssh://git@github.com/jmx2033/dsh-jingwei.git` 的 `main`。不发布 npm 包，不改同砚，不重启当前 DSH。

1. 入口顺序已核实：安装profile中的 `dsh-context` conversation.view 编队 `order:30`（仅 `fleetTab=show` 时注册）→ 经纬图 `38` → 同砚 `39`；宿主合约为order升序。profile文件位置与条件写入 `COMPARISON.md`。
2. 已完成与 `dsh-super-agent@0.0.5` 的固定README版本对照（仅记录对方README声明，未假称验证其源码/真实行为）。UX已完成：用可选 `uiWorkspace.openSession` 从计划角色会话列表直达对应快照sessionId；宿主缺能力时禁用并说明；同步跳转错误显示在触发会话行。client回归覆盖透传、sessionId、失败及无能力状态。
3. 双视口实测发现并修复移动端进度/产物说明被网格列挤成窄列；随后发现顶部失败回执在长计划页不可见，已改为显示在对应会话行并增加回归。
4. 测试与打包：`node --check client.js` 通过；`node --test --test-isolation=none test/client.test.mjs` 21/21；`node --test --test-isolation=none test/*.test.mjs` 109/109、零跳过；`npm run check` 110通过、1跳过（Playwright未安装的UI测试）；六场景demo通过；包清单18/18；最终包20文件。最终tgz已离线安装且成功导入 `dsh-jingwei@0.1.0`。
5. BSK离线fixture加载仓库真实client/CSS，使用本地DOM/Hook shim，不联网、不连接宿主。390×844实测文档宽390；1440×900桌面文档宽1425（含滚动条，无横向溢出）。完整手机页文字可读；失败样本点击后行内错误显示，浏览器控制台0错误。截图与日志在 `../artifacts/jingwei-20261218/`。
6. 独立只读复核 `collab-8a41a297-2630-4c81-80f7-962fe46e44b6` 结束：代码/守卫/fixture安全边界无should/blocker，独立109/109测试通过。复核者无法独立读取仓库外截图或复现被关闭的fixture错误场景；上述视觉行为由来源会话实测，不把审查者的受限复核算作该证据。
7. 最终离线包 `../artifacts/jingwei-20261218/dsh-jingwei-0.1.0.tgz`：20文件、67151 bytes、SHA256 `f3e65bca7ef8e39cfe9b674004cdf77295ed670b1814704ee383d6c6c7ca54ee`。临时目录offline install及入口import均通过。

本轮开始前基线：`node --test --test-isolation=none test/*.test.mjs` 109/109，包清单18 reachable文件；此前双视口截图、离线安装与独立复核证据见本文件后段和 `../artifacts/jingwei-20261218/`。origin 已配置为 `ssh://git@github.com/jmx2033/dsh-jingwei.git`；本地 `main` 无提交，`git ls-remote origin refs/heads/main` 无返回（远端main为空）。用户现已明确授权初始提交/推送；首次提交包含经纬目录39个普通文件，无文件大于5MiB。

## Goal

在 `D:\dsh-plugins\dsh-jingwei` 完成三阶段经纬升级并持续同步经用户授权的 GitHub `origin/main`。每阶段具备行为回归、运行验证、独立只读复核；拒绝不安全修改，保留当前 DSH 实例不重启。阶段范围和验收见 `PLAN.md` 的“三阶段增量路线”。

## Done

- `PLAN.md` 记录架构边界、同砚适配契约、发布核验和最终审批闭环；Router 只读，全局一次只派发一个 Worker 节点。
- 领域与 Journal：事件/reducer 持久化规划归属、计划审批、最终审批、节点派发意图、任务游标和完整 taskResult；可恢复未完成 dispatch intent；兼容旧请求与旧计划缺失 `requireFinalApproval`，默认关闭。
- 最终审批：请求时冻结开关；节点全部成功后进入 `awaitingFinalApproval`；计划 owner approve 转 `completed`、reject 转 `cancelled`。`plan/decision` 显式携带 `phase=initial|final`，旧客户端缺省只按 initial 兼容；拒绝确认打开时冻结阶段和文案；跨阶段不复用 decisionId，同阶段重试不重复记录，过期初审请求不会升级为最终审批。重启保持等待和执行设置锁。
- 六套版本化工作流覆盖软件/IT、游戏、视频、教学、逆向与网络安全；角色可编辑，工作流配置在计划中冻结。适配器遵守 Router read-only、Worker scope 和 requestId 幂等。
- UI/RPC/tools 支持角色配置、计划与最终交付审批、人工门禁、节点恢复、锁定设置、键盘导航和安全 artifact 链接。命令门禁只运行 allowlist argv，限制 cwd、超时与输出。
- 交付文件包括 README、CHANGELOG、MIT LICENSE、确定性六场景 demo 和 package files checker；package 不标记为 private。
- 最终审批阶段已完成两轮独立复核：首轮发现缺省 phase 可升级、跨阶段 decisionId 可被幂等早返绕过；修复复核 `collab-24464e8d-00de-4274-b4aa-1e8c9c542253` 确认两项已关闭且无回归。`test/orchestrator.test.mjs` 覆盖旧载荷、显式 final、同阶段重试与跨阶段冲突。
- 最近全量验证：`node --test --test-isolation=none test/*.test.mjs` => 109/109；`node scripts/check-package-files.mjs` => 18 reachable files included；六类 demo 成功；离线 pack列20个文件并完成offline install和 `import('dsh-jingwei')`。

## Next

1. 跑全量基线、六场景demo、package checker和diff检查；显式暂存经纬39个文件，检查暂存文件名，然后创建初始检查点并推送 `origin/main`。
2. 第一阶段先为三个工作区页签加统一SVG图标及回归；再实现主会话owner范围内的工作台筛选、检索、事件说明和journal cursor分页，限制事件摘要字段并测试跨owner隔离。
3. 第一阶段在本地桌面/手机fixture验收，独立审查，修复审查发现，完整复验后提交并推送阶段检查点。
4. 之后按 `PLAN.md` 的阶段验收顺序推进计划修订/DAG及受控并行。

## Open issues

- 用户已在当前 DSH Desktop 安装并展示经纬界面；新代码尚未在宿主重启/运行时切换。既有视觉回归使用本地DOM/Hook shim，未证明宿主React生命周期或真实会话导航。
- `dsh-session-collab` 打包白名单对 `session-api.js`、`role-sessions.js` 的分发覆盖仍需底座维护方独立确认；经纬不修改该仓库。
- 审批owner与计划创建会话绑定，没有owner转交或管理员接管；该行为和依赖限制已在README中说明。

## Key facts

- 当前工作目录：`D:\dsh-plugins`；经纬仓库：`D:\dsh-plugins\dsh-jingwei`；同砚仓库：`D:\dsh-plugins\dsh-session-collab`。
- Node：`v24.21.0`。Windows 沙箱下默认 `node --test` 曾因测试隔离进程 `spawn EPERM` 失败；本机可用 `node --test --test-isolation=none ...`。
- 同砚 `sessionApi` v1 提供 `roleSessions.ensure/restore`、`taskEvents.replay`；delegate 位于 `sessionCollab.tools.delegate`，必须透传调用 `exec` 和持久 requestId。
- `runtime.snapshot({sourceSessionId?})` 是 RPC 正式读取方法；实现同时保留 `getSnapshot` alias。
- `dsh-jingwei` 是无提交历史的嵌套仓库；origin为 `ssh://git@github.com/jmx2033/dsh-jingwei.git`，本地/远端main当前为空；用户已明确授权本次同步。父 `D:\dsh-plugins` 含其他工作，不整理或提交父仓库内容。
