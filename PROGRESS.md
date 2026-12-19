# Progress

## Goal

在 `D:\dsh-plugins\dsh-jingwei` 按用户批准的三阶段路线开发、实测、独立复核，再同步 GitHub。阶段范围见 [PLAN](PLAN.md) 和 [Backlog](docs/jingwei-backlog.csv)。每阶段测试与复核通过后才进入下一阶段或推送阶段检查点。不发布 npm 包、不修改 `dsh-session-collab`、不重启当前 DSH；父目录 TODO 板等其他项目不属于本次验收或提交。

## Done

- 基线实现：可恢复 DAG/append-only journal、只读 Router、六套工作流、冻结角色配置、owner 初审/最终审批、人工门禁、节点恢复、角色会话跳转与客户端/RPC；调度仍为全局一个活跃 Worker。
- S1 已实现：三个带可访问文字的统一 SVG 页签、owner 工作台与待处理收件箱、进行中/历史和状态筛选、分页前搜索、请求转计划去重、实体 lastEvent 排序、独立计数说明、按需事件摘要和分页/重试。设置页只读最小锁字段，可信来源验证和 owner 裁剪保留。
- S1 首轮审查 `collab-7d45c025-44a2-4173-a068-cfacb6bc820b` 提出 R1/R2/R3；三项均补有效失败回归后修复：目标计划不混入同 owner 的其他任务事件；mutation 锁按来源/token 清理；详情补真实焦点目标。
- S1 返修独立复核 `collab-ce7cdca9-7bc6-49b0-8a9f-cdf203f99c58` 为 **APPROVE**，无 blocker/should/nit。审查者实测 React/client/orchestrator 45/45；完整 runner 133 项、132 通过、0 失败、1 Playwright skip。原复用请求 `collab-592d49e6-5d35-44b2-adb6-8a4dcca596ae` 当时只有投递事件；其沉默不作为通过或停止证据，返修结论来自新复核。
- R0-04 路径增量已修复：domain 以 native path.relative 比较仓库身份，Windows 大小写等价而 POSIX 保持区分；配置提前拒绝根/盘符/..工作目录；通用配置与 journal 测试改用 native absolute path，Windows 专用断言保留。真实门禁验证了中文和空格子目录的 cwd。
- 路径独立复核 `collab-3a7eefd8-6d2c-46ca-aec0-31fa576a0ed7` 为 **APPROVE**，无未决代码问题；Windows 定向35/35、完整检查通过。不是 Linux 执行证据。
- 主会话最近完整实测：Windows Node v24.21.0，`node --test --test-isolation=none test/*.test.mjs` **131/131、0 skip**；`npm run check` **132 pass、0 fail、1 Playwright skip**；demo all exit0；package checker18/18；diff whitespace通过。完整 runner 多出的测试来自 scripts 下的测试，故与 test/*.test.mjs 数量不同。
- [真实 React DOM 测试](test/client-react.test.mjs) 5/5，使用固定开发依赖 React/ReactDOM18.3.1 和 jsdom26.1.0。新临时目录 npm ci --offline --ignore-scripts 后亦5/5；运行时无新增依赖，pack dry-run无test/node_modules。
- 卸载阳性对照使用真实React useState，只包装setter计数；当前ConversationView/SettingsView卸载后均0次，在内存禁用alive守卫后分别2次/4次。不能仅以React18无警告声称清理有效。
- [真实浏览器证据](../artifacts/jingwei-real-react-20261219/browser-evidence.json)：Edge159.0.0.0、真实React18.3.1、实际client.js/client.css，独立Agent Window、本地API stub，**不是 DSH 宿主集成**。1440×900及390×844无横向溢出，可见非checkbox控件最小高度44px；三个SVG保留文字并设aria-hidden/focusable；中文、长ID、空态和inbox真实focus通过。
- [桌面截图](../artifacts/jingwei-real-react-20261219/desktop-map.png)和[移动截图](../artifacts/jingwei-real-react-20261219/mobile-map.png)在经纬仓库外，不纳入提交。JSON关键断言与文件存在性已复验；夹具窗口已关闭，作业pwsh-e31027619a9849ec已killed，本机64928无监听。
- README/CHANGELOG 已补S1使用说明、开发依赖安装和测试命令、证据边界，明确未发布/待阶段验收。

## Current acceptance boundary

- S1 代码与路径返修的独立复核均已通过；**S1-06/R0-04 尚未整体关闭**，S2/S3 未开始，S1 代码未提交/推送。
- 真实 Linux 测试仍缺 runner。用户已明确授权临时Linux容器；实际启动现有Docker Desktop后，引擎因 `Virtual Machine Platform not enabled` / `No virtualization available` 失败。作业pwsh-3795d740ca074a0e exit1，backend日志303–306、386行有直接证据，用户截图一致。没有拉镜像或启动容器；没有启用系统组件、更新WSL、改BIOS或重启系统。
- Linux输入快照已准备在系统TEMP：45文件、753595字节，含锁文件与真实React测试，不含宿主node_modules。git中文转义问题已用core.quotepath=false纠正并核对45/45。它只是待运行输入，不是Linux测试结果。
- 真实宿主加载仍未核实。此前隔离Agent页返回 authentication required，未获取/搬运凭据或绕过认证。2026-12-19本轮13:59:41锚点后，当前宿主的jingwei_status真实返回lastSeq=3379、taskEventCursor=3379、空可见计划/请求、configurationLocked=false；只能证明状态工具可调用，返回没有构建版本，不能证明S1客户端已加载，也不据此推断全局没有其他owner计划。
- 本轮收到的TODO板复审 `collab-a7e3d9ec-9fc4-4afe-8465-97a47978292d` 属于另一个仓库，不作为经纬通过证据，不处理或纳入经纬提交。

## Next

当前优先收取原审查者对 R4 的复核：两项卸载测试已直接断言真实 setter 在 cleanup 后调用为零，另有两个移除守卫的阳性对照。R4 关闭后，再依次执行以下平台与宿主验收；此前 APPROVE 不覆盖这一轮测试增量。

1. 获取可用且授权的真实Linux runner，运行锁文件干净安装、`node --test --test-isolation=none test/*.test.mjs`、`npm run check`、demo all和包检查，记录平台/Node/失败/跳过。不要重试已证实缺虚拟化的Docker启动，不把POSIX解析模拟当Linux运行；启用系统组件或使用新外部runner须有对应授权。
2. 在可访问的当前宿主核实S1构建及UI/RPC接线，遵守不重启DSH、不搬运认证凭据的限制；现有工具可调用和真实React fixture不足以关闭这一项。
3. 两项缺口补齐后核对S1-06门槛，对新增修复自测/独立复核；无新代码变化不重开已通过的R1/R2/R3审查。显式路径提交并按兼容同步流程推S1检查点。
4. S1合流后错峰处理R0可靠性前置：优先独立复现D1/D3、未知尝试占用与恢复/迟到回执，再补Router工具回执、规范化提交幂等、服务预检和可见轮询故障。报告提及的探针脚本未提供，D1～D5不能当作已解决。底座缺包交维护方，不改同砚。
5. S2先只读依赖图，再实现独立内容版本；修订与审批在串行写路径检查预期版本，冻结owner/权限/仓库，新版本重新验证审批，审批后禁止静默修改。S2-05依赖R0-11。
6. B1按Backlog准备软件六岗位正负例与端到端样板；S3先冲突模拟与只读隔离，再实现可配上限（默认1）、写尝试独立worktree及冲突/异常恢复，实测复审后决定启用。

## Open questions

- 需要真正可运行Linux的环境，或用户明确调整平台验收范围。已授权本机容器不等于授权更改系统虚拟化组件；没有擅自调整门槛。
- 当前宿主客户端构建/加载证据仍需获得；不能因GUI地址改变而推断用户做过重启或S1已加载。
- 审批owner绑定请求主会话，没有owner转交或管理员接管。
- 同砚session-api/role-sessions分发覆盖仍由底座维护方确认，不纳入本仓修复。

## Key facts

- 工作目录 `D:\dsh-plugins`，经纬是嵌套独立仓库；Git/测试命令显式workdir `D:\dsh-plugins\dsh-jingwei`。当前HEAD `1acd5d8636a962f4d64d39f001f4dd805b915e24`；暂存区为空。
- 当前宿主URL由运行时给定，本轮为 `http://127.0.0.1:54598`；DSH实现checkout不是经纬工作目录。无新宿主服务或替代服务器。
- Windows测试使用 `--test-isolation=none`；Node隔离runner曾因spawn EPERM失败。ignore中的node_modules只用于开发测试。
- snapshot按可信sourceSessionId裁剪；无来源用户RPC不返回计划/请求。settingsLock只返回locked/reasonCode/settingsRevision。lastSeq是全局journal水位，taskEventCursor是同砚事件源游标，都不是owner待办数。
- journal.readAfter(after,limit)使用连续seq切片并返回events/after/nextCursor/latestSeq/hasMore；摘要按owner/plan白名单过滤，空页也可能需要推进游标。
- 同砚sessionApi v1：roleSessions.ensure/restore与taskEvents.replay；delegate透传exec和持久requestId。内置六工作流35岗位；旧材料的扩充数量只是后续建议。
- [路线图V2](docs/jingwei-roadmap-v2.md)、[百工V2](docs/jingwei-baigong-v2.md)、Backlog和原始设计材料已与用户原件摘要核对；41个ID唯一、前置存在无环。详细历史决策在 [.st-ledger.tsv](.st-ledger.tsv)。

## GitHub synchronization

- 用户授权 `ssh://git@github.com/jmx2033/dsh-jingwei.git` 的main，初始代码基线与指导文档已普通push并复核。初始源提交0e9bb1f，现源HEAD1acd5d8；S1实现仍留工作树，不将文档同步误称S1检查点。
- 源仓库实测对象格式SHA-1；远端接收端声明SHA-256，两个仓库哈希不能直接比对。兼容bare仓库 `D:\dsh-plugins\artifacts\jingwei-github-sha256.git` 保留作者/时间/历史。
- 最近兼容与远端main相同：`f547cd005d5b05b0c703e14a538028c6341cf9bbb1c7e463a5d5629165765208`。完整历史导出693958字节，SHA256 `e1f589d6d28d6b1f6af1993b8208f351c97ee9aa74467f9e1e653dad9868d808`，fsck通过；[同步证据](../artifacts/jingwei-sync-2026-12-18T15-00-46-599Z/sync-evidence.json)。
- 同步前先ls-remote确认远端main仍等于兼容main；源fast-export用source.marks，兼容fast-import用github.marks。导入后完整历史导出逐字节比对，再普通push和ls-remote复验。
- Windows使用原生 `C:\Windows\System32\OpenSSH\ssh.exe`。不force、不改历史，不清别的会话暂存。提交前检查status和cached；显式列路径，`git commit --only -m ... -- <paths>`，若有.githooks/pre-commit.cmd先运行。只提交已审且验收通过的对应阶段内容。

本轮交接复验（2026-12-19T14:03:22.8270918+08:00）：重新运行 test/*.test.mjs，131/131通过、0失败、0跳过；包检查18/18。仅更新进度记录，业务与测试实现未变。

## R4 卸载回归补强（本轮锚点 2026-12-19T14:07:30+08:00）

原审查者迟到回传CHANGES：R1/R2/R3有效，新增R4指出卸载后DOM为空/console无错误不能证明无迟到setter。已在隔离TEMP副本移除守卫，现有两项卸载测试仍2/2通过，复现测试盲点。最小返修计划：1）仅在真实React测试夹具包装真实useState setter并保持setter身份稳定，记录cleanup之后调用；2）正常卸载断言零次，加入去守卫阳性对照，并以独立副本验证原断言变红；3）全量自测后交原审查者只读复核R4。业务client实现不变，原S1批准不足以关闭新测试问题。

R4返修实测（2026-12-19T14:12:49.2145871+08:00）：test/client-react.test.mjs仅包装并委托真实React.useState，通过WeakMap保持setter身份稳定；unmount完成时开启迟到调用计数。原有两项卸载测试新增零调用断言，新增两项内存去守卫阳性对照。真实React套件7/7；独立隔离副本移除守卫后，两项正常卸载断言准确失败，分别2!==0和4!==0，子runner退出1已被外层按预期校验。生产client未修改。完整test/*.test.mjs133/133、0skip；npm run check134pass、0fail、1Playwrightskip；demo all退出0，package checker18/18，pack dry-run20文件且无test/node_modules，diff空白通过。R4待原审查者复核，阶段门槛未关闭。

R4只读复核已投递给提出问题的原审查者session-407bc5fa-ce99-4090-88f7-91a0d3dcfb9a，任务collab-1eee440b-6746-4ec1-abe1-7ffbd1c67aac；冻结真实React测试，等待结论。
