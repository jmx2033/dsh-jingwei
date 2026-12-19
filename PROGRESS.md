# Progress

## Goal

在 `D:\dsh-plugins\dsh-jingwei` 完成用户批准的三阶段路线；范围见 [PLAN](PLAN.md) 和 [Backlog](docs/jingwei-backlog.csv)。每阶段实现、真实测试、独立复核、返修复验后才进入下一阶段并同步 GitHub。不发布 npm 包、不修改 `dsh-session-collab`、不重启当前 DSH。父工作区 TODO 属于其他项目。

## Done

- 基线：可恢复 DAG/append-only journal、只读 Router、六工作流35岗位、冻结角色配置、owner 初审/最终审批、人工门禁、节点恢复、角色会话跳转和客户端/RPC；调度仍为全局一个活跃 Worker。
- S1：三个保留可访问文字的统一 SVG 页签、owner 工作台/收件箱、状态分类/历史、分页前搜索、请求转计划去重、实体 lastEvent 排序、计数说明、按需事件摘要/分页/重试、设置锁最小返回和可信来源隔离。
- S1 首审 `collab-7d45c025-44a2-4173-a068-cfacb6bc820b` 的 R1/R2/R3 已通过失败回归修复；返修复核 `collab-ce7cdca9-7bc6-49b0-8a9f-cdf203f99c58` APPROVE。同 owner 的其他计划事件不泄露；busy 按来源/token 清理；详情有真实焦点目标。迟到原复核 `collab-592d49e6-5d35-44b2-adb6-8a4dcca596ae` 也确认三项有效，另提出 R4 测试盲点。
- R4 已固化修复：[真实 React 测试](test/client-react.test.mjs) 用真实 useState，仅包装 setter 并通过 WeakMap 保留身份；卸载后计数要求0，两个去守卫内存阳性对照要求非零。旧测试在破坏性副本2/2错误通过；补强后原两项正常断言分别以2!==0、4!==0准确失败，外层按预期exit1校验。业务client未改。复核 `collab-2f55e94b-cd8f-49ea-8aba-94205bd2eb5e` 对 R4 **APPROVE**，真实React 7/7和破坏性对照均独立复跑。旧复用任务 `collab-1eee440b-6746-4ec1-abe1-7ffbd1c67aac` 最后仍未决，不把新结论当作其已停止证据。
- R0-04：native path.relative 比较仓库身份，Windows保留大小写等价而POSIX区分；配置提前拒绝根/盘符/..目录；通用配置/journal测试使用native绝对路径并保留Windows专测；真实门禁子进程验证中文和空格cwd。路径复核 `collab-3a7eefd8-6d2c-46ca-aec0-31fa576a0ed7` APPROVE。
- Windows Node24.21.0实测：`node --test --test-isolation=none test/*.test.mjs` **133/133、0skip**；`npm run check` **134pass、0fail、1Playwrightskip**；demo all exit0；package checker18/18；pack dry-run20文件，无test/node_modules；diff whitespace通过。
- 开发依赖固定React/ReactDOM18.3.1和jsdom26.1.0，生产依赖为空。独立临时源快照锁文件离线干净安装44包后，同样通过上述133项回归及check/demo/package命令。React18不警告卸载setState，故不能只用console无错误证明alive守卫。
- [真实浏览器证据](../artifacts/jingwei-real-react-20261219/browser-evidence.json)：Edge159.0.0.0、真实React18.3.1、实际client.js/client.css、本地API stub，**不是DSH宿主集成**。1440×900/390×844无横溢，可见非checkbox控件最小高44px；三个SVG保留文字并设aria-hidden/focusable，中文/长ID/空态和inbox真实focus通过。[桌面图](../artifacts/jingwei-real-react-20261219/desktop-map.png)、[移动图](../artifacts/jingwei-real-react-20261219/mobile-map.png)在仓库外。夹具窗口已关、作业pwsh-e31027619a9849ec已killed、64928无监听。
- README/CHANGELOG已补S1行为、安装/测试命令和证据边界，未宣称已发布。

## Linux verification — measured

- 本机已授权容器路径失败：Docker Desktop引擎因 `Virtual Machine Platform not enabled` / `No virtualization available` 无法启动。未拉镜像、未启用系统组件、未改BIOS/WSL或重启；不再重复启动。Remote Host只读盘点为空。
- 转用已授权同一GitHub仓库的独立验收分支 `verify/s1-linux-20261219`。候选工作流经 `collab-2f55e94b-cd8f-49ea-8aba-94205bd2eb5e` **APPROVE（静态）**；仅该分支push触发，Ubuntu24.04、Node24.21.0、10分钟、contents只读，checkout不保留凭据，GIT_DEFAULT_HASH=sha256。无npm发布/部署/DSH启动步骤。
- 2026-12-19T14:45记录：独立SHA-256临时仓的验收输入提交 `3789285791093b018168c16105cc3d07d37e863df30d4becff0229e28f28967f` 普通push成功。该分支不是main的S1验收检查点。推前/推后main都为 `f547cd005d5b05b0c703e14a538028c6341cf9bbb1c7e463a5d5629165765208`；原源码HEAD/暂存区未改。[发布证据](../artifacts/jingwei-ci-publication-20261219-143336.json)。
- [Actions run 50456047027](https://github.com/jmx2033/dsh-jingwei/actions/runs/50456047027) 的job155684731711为 **success**，head_sha与上面验收输入一致，runner标签ubuntu-24.04；checkout、Node安装、Linux平台断言、锁文件安装、显式回归、check、demo和package步骤全部success。[保存的GitHub jobs API原始元数据](../artifacts/jingwei-linux-run-50456047027/job.json)。这是实际Linux执行证据，不是POSIX模拟。
- 公共log下载返回403，未搬运认证凭据；没有逐条测试输出，故不编造Linux逐项计数。Linux结论限于对应已核实命令全部成功；Windows确切计数单列。
- 2026-12-19T15:54:20本轮锚点后复验：job候选SHA/分支/Ubuntu标签与12个success步骤一致；当前31个js/mjs/css/json源码与测试文件SHA256全部匹配受测快照，确认运行的是本轮R4补强版本。R0-04的Windows/Linux通过证据已具备。

## Current acceptance boundary

- R1/R2/R3/R4与路径增量独立复核都已通过；真实React、真实浏览器fixture和真实Linux命令已验证。**S1-01至S1-06及R0-04的原明确行为门槛已通过，正在建立main检查点；S2/S3未开始。**
- desktop profile解析dsh-jingwei实际为本源码目录；磁盘client/runtime/rpc内容一致。生产54598监听进程启动于2026-12-19T13:54:52，晚于这些业务源码修改，但这些事实不能证明内存模块版本或完整UI接线。
- 独立Agent页访问当前GUI仍为authentication required；观察窗口jhqd已关。没有获取/搬运凭据或绕过认证，没有访问真实board/journal。jingwei_status真实可调用，但无构建标识，不能独立证明S1客户端生效。
- 本轮只读调查 `jingwei-host-recovery` 核对PLAN:24/26及Backlog S1-05/06：实施建议提到隔离宿主/Playwright，但明确验收栏是两viewport无横溢、44px、切换无自动审批，以及区分fixture/宿主。现有真实React/Edge与行为回归满足原标准；此前把完整真实host当S1硬前置属于自行加严，已纠正。真实host仍未通过，保留R0-03与S3的原联调/隔离门槛。没有通过修改原Backlog来放宽要求。
- 另一个TODO板仓库的复核不作为经纬证据或提交内容。

## Next

1. 核对本次S1检查点的同步证据后，开始S2-01只读依赖图与列表联动；R0可靠性按对应前置错峰处理，修订写路径和S2整体检查点仍受R0-06/09/11约束。
2. 真实DSH双包/宿主联调归R0-03。调查证实只设DSH_HOME仍共享Electron userData，直接host入口依赖Electron IPC回传认证URL；未证明完整隔离前不启动，不读取生产凭据。
3. S1同步后按原阶段继续；无需为已批准R1–R4无限重审，也不以本次行为验收代替实际宿主通过。
4. S1合流后错峰处理R0可靠性前置：独立复现D1/D3、未知尝试占用、恢复/迟到回执；补Router工具回执、规范化提交幂等、服务预检和可见轮询故障。材料提及探针未提供，不能当已修；底座缺包交维护方，不改同砚。
5. S2先只读依赖图，再内容版本；修订/审批在串行写路径检查预期版本，冻结owner/权限/仓库，新版本重新验证和审批，审批后禁止静默变更。S2-05依赖R0-11。
6. B1按Backlog准备软件六岗位正负例；S3先冲突模拟/只读隔离，再可配上限（默认1）/写尝试独立worktree/冲突与异常恢复；实测复核后决定开放并行写。

## Key facts

- 根cwd `D:\dsh-plugins`；经纬是独立嵌套仓库，所有命令显式workdir。源HEAD `1acd5d8636a962f4d64d39f001f4dd805b915e24`；本次检查点显式纳入23个S1源码、测试、锁文件和文档路径（含PLAN验收记录）。源与远端哈希及完整历史核对结果保存在下述同步证据；不包含父工作区或仓库外产物。当前GUI由运行时给定为 `http://127.0.0.1:54598`，实现checkout是另一目录，不启动替代生产服务器。
- 用户已再次说“继续”，goal `goal-351f1774-010b-4aa6-9d2d-2aabdb65688f` 已resume，revision7、active/armed，三阶段未完成。只在全目标实际达成后读goal并complete。
- Windows使用 `--test-isolation=none`；隔离runner曾spawn EPERM。node_modules仅开发，ignore中。
- snapshot按可信sourceSessionId裁剪；无来源用户RPC不返回计划/请求；settingsLock只返回locked/reasonCode/settingsRevision。lastSeq是全局journal水位，taskEventCursor是同砚事件源游标，均非owner待办数。
- journal.readAfter(after,limit)使用连续seq切片；摘要按owner/plan白名单过滤，空页也可能推进游标；读取固定水位且限制扫描量。
- 同砚sessionApi v1，roleSessions.ensure/restore、taskEvents.replay和delegate持久requestId。既有35岗位；扩充仅为后续建议。审批owner绑定请求主会话，无owner移交/管理员接管。
- [路线图V2](docs/jingwei-roadmap-v2.md)、[百工V2](docs/jingwei-baigong-v2.md)、Backlog等已与用户原件核对；41个ID唯一、前置存在无环。详细决策见 [.st-ledger.tsv](.st-ledger.tsv)。

## GitHub synchronization

- 授权origin `ssh://git@github.com/jmx2033/dsh-jingwei.git`；不force、不重写历史、不创建PR或合并无关项目。
- 源仓SHA-1、目标SHA-256；兼容bare `D:\dsh-plugins\artifacts\jingwei-github-sha256.git`。main最后同步 `f547cd005d5b05b0c703e14a538028c6341cf9bbb1c7e463a5d5629165765208`，完整历史导出693958字节、SHA256 `e1f589d6d28d6b1f6af1993b8208f351c97ee9aa74467f9e1e653dad9868d808`，[历史证据](../artifacts/jingwei-sync-2026-12-18T15-00-46-599Z/sync-evidence.json)。
- 推main前ls-remote确认仍等于兼容main。源fast-export使用source.marks，兼容fast-import使用github.marks；完整导出逐字节比对后普通push，再ls-remote核对。验收分支独立，不挪main标记或用它代替源历史同步。
- 原生 `C:\Windows\System32\OpenSSH\ssh.exe`，BatchMode避免凭据弹窗。提交前status/cached检查，显式列路径，`git commit --only -m ... -- <paths>`；若有.githooks/pre-commit.cmd先运行。不清其他会话暂存，不提交仓库外证据或测试node_modules。

## S1 checkpoint synchronization record

本次检查点提交与普通push的机器证据目录：`D:/dsh-plugins/artifacts/jingwei-s1-sync-2026-12-19T08-05-46.644Z`，完成后的记录为其中的sync-evidence.json。仅该记录的remoteVerified/fullHistoryIdentical均为true时视为main同步成功；源仓与兼容仓的实际HEAD以该证据及git命令核对，不以正文旧基线哈希替代。本次没有发布npm、重启DSH或改动同砚。
