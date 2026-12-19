# 同砚·经纬发布候选实施计划

## 目标

在 `D:\dsh-plugins\dsh-jingwei` 完成可实际集成、发布准备质量的经纬插件：可恢复 DAG 编排、只读 Router、全局单活跃 Worker、多场景角色分工预设、门禁与人工审批、独立 UI/RPC、演示、文档和完整核验。用户已明确授权把当前基线及各阶段复审通过的检查点推送至已配置 GitHub `origin/main`；不发布npm包。

不得直接修改 `D:\dsh-plugins\dsh-session-collab`；必要的底座改动通过用户指定的协调会话处理。

## 开发指导来源（2026-12-18）

用户已指定以下四份文档作为后续开发指导。下载目录/桌面原件与仓库副本的 SHA-256 已逐组核对一致；维护与派工引用仓库 `docs/` 副本，原文保持不变。

- [技术路线图 V2](docs/jingwei-roadmap-v2.md)：技术约束、阶段顺序、故障场景、兼容性及验收边界。
- [Backlog](docs/jingwei-backlog.csv)：41 项工作的编号、优先级、前置关系、责任范围和失败处理；派工和复审均引用对应编号。
- [百工实施手册 V2](docs/jingwei-baigong-v2.md)：六工作流、35 岗位的输入、技能草案、交付物、负例与验收样例。
- [开发设计原始讨论](<docs/同砚·经纬（dsh-jingwei开发设计 .txt>)：产品方向、资源参考与演进讨论。与 V2 不一致时，以具体的 V2 约束和已核实代码为准。

本项目采用上述文档分工与 V2 优先的实施口径，这是本轮对齐决定，原文并未声明统一覆盖规则。直接用户指令仍优先。文档中的“已复现”属于作者对指定旧提交的观测，须在当前代码或隔离基线复现后才记作本项目实测；技能 ID、接口名、工期和未来 schema 示例不能视为已安装、已实现或已批准的运行能力。CSV 原始核对状态不自动变成完成记录，实际结果登记在 PROGRESS 与提交检查点。

当前执行继续沿 S1 → S2 → S3 主线。R0 可靠性工作按对应前置插入；B1 软件样板可先准备内容与负例，运行时代码错峰合入。B2、R1、X 是后续规划，不因本次阅读自动批量启动或改动跨会话 TODO 板。下方旧 MVP 实施段落保留为设计沿革，现状以最新检查点与实测为准。

## 三阶段增量路线（按 V2 对齐）

每阶段按“实现 → 真实回归 → 独立只读复审 → 修复复验 → 提交并同步 GitHub”推进；阶段门槛未满足时明确记录未决项。不得重启当前使用中的 DSH。离线演示、DOM/Hook fixture、真实 React 和真实宿主证据分别记录。P0 阻断其对应检查点，不阻止独立且安全的 UI/文档工作。

1. **S1-01 至 S1-06：工作台、收件箱与只读事件。** 保留入口顺序及三个页签文字，增加统一线性 SVG；请求已有 planId 时合并为一个实体，按“待我处理 / 进行中 / 历史”分类，可检索标题、目标、planId、requestId，查询先于分页。人工/评审门禁与命令门禁区分。S1-02 为 P0：设置页只取锁状态、通用原因码、设置版本；用户侧缺少可信来源时不返回计划详情，锁未知时禁止编辑。事件每页最多 100 条，只投影 owner 范围的白名单摘要，固定读取水位、限制扫描量、按实际检查位置推进游标；空页可继续，越界游标不倒退，不回显原始文本、绝对路径或其他 owner 标识。`lastSeq`、`taskEventCursor` 与当前会话待办数分别解释。切换会话先清空选择、计数和缓存，所有异步响应按来源及代次核对。验收包含 0/1/99/100/101 条、两 owner 交错、跨无关页、读取时追加、失败重试、390×844/1440×900、44px 控件与真实 React 挂卸载。S1-06 依赖 S1-05 与 R0-04，独立复审通过才进入 S2。
2. **S2-01 至 S2-05：只读依赖图，再做初审前修订。** 图与有序列表联动，覆盖长链、菱形、汇合和 100 节点；缺少可靠时长时只称“最长依赖链（按节点数）”。内容版本与会随状态变化的 plan.version 分开。仅原 owner 在 awaitingApproval、从未批准、无执行意图时可修订；仓库、请求归属、权限快照和终审规则冻结。修订与审批在串行写入/reducer 中原子校验预期内容版本；同修订 ID 异内容、缺版本的已修订计划审批、旧版本批准、审批后修改均拒绝。单事件落盘，非法候选不改变原计划。覆盖并发修订/审批两种先后、重启回放、旧日志、中文载荷边界；停用入口仍保留新事件读取器。R0-09 是内容版本前置，R0-06 是写路径校验前置，S2-05 还依赖串行可靠性复审 R0-11。
3. **S3-01 至 S3-05：受控并行实验与明确启用结论。** 默认并行度 1；先纯模拟候选与路径/会话冲突，零额外派发，再在隔离宿主证明只读权限及会话绑定。不能证明隔离则保持串行并记录理由，这可以作为本阶段有效结论。只有隔离通过才实施每次写尝试独立 worktree、租约/基准/实际执行目录一致性、范围重叠检查与崩溃回收演练。同一 Worker 会话仍串行；dirty 或未知进程不自动回收，产物只形成待接收候选，计划批准不产生自动合并、推送或部署权限。S3-05 依赖 S2-05 与 S3-02，开放并行写还需 S3-03/04 通过。

## S1 行为验收记录（2026-12-19）

S1-01 至 S1-06 与 R0-04 的明确行为门槛已通过：Windows 回归133/133、真实React7/7、真实Edge/React夹具的390×844与1440×900布局及44px控件、来源切换无自动审批、Ubuntu24.04工作流全部命令成功，R1–R4和路径修复均获独立批准。Linux作业为 [50456047027](https://github.com/jmx2033/dsh-jingwei/actions/runs/50456047027)。详细证据与限制见 [PROGRESS](PROGRESS.md)。

Backlog的S1-05验收栏要求尺寸、触控目标与切换行为，S1-06要求无本阶段阻断且区分fixture与宿主证据；没有将完整DSH加载设为S1的额外前置。当前结果按真实React/浏览器夹具记录，不声称实际宿主集成已通过；完整双包/宿主联调保留在R0-03，S3的权限与会话隔离门槛也保持原要求。Backlog原始核对状态保留，实际完成记录以本节、PROGRESS和检查点为准。

## 穿插的可靠性与百工工作

- **R0-01/02/03/04**：同砚包缺文件交底座维护方；经纬补全 v1/ensure/restore/replay/delegate/getTask 预检及跨平台路径用例。双包干净安装和隔离宿主联调未通过时不宣称新安装就绪；不复制底座代码或改当前宿主掩盖缺包。
- **R0-05/06/07（P0）**：S1 当前实现者保留在途文件所有权，合流后独立复现 D1/D3 并修复。投递未知仍占用串行写范围；业务 blocked 与可能仍在写入分别记录；角色禁用、权限/路径、合成文本超长在 intent 前拒绝；恢复确认、尝试号、同键核对/新尝试重试、迟到回执隔离均持久化并测试竞态。
- **R0-08/09/10/11**：Router 明确调用提交工具，缺回执留待补交而不解析任意完成正文。提交幂等比较规范业务输入，排除服务端生成 ID/时间；同键重试返原回执。轮询故障脱敏可见且不跳过游标缺口。串行可靠性复审与真实故障恢复是后续检查点前置。
- **B1-01 至 B1-06**：先软件六岗位 12 个正/负样例和 4 个端到端样例，再落实工作流 (id, version) 精确查找、技能索引/许可/依赖/摘要冻结、产物来源与尝试绑定、必过检查可信来源、门禁决定幂等。Role、Skill、Tool、Contract、Gate 分开；现有 Skills 文本仍是说明，未经宿主发现/调用验证不能标为已执行。旧计划未声明的必过策略保留原义。软件样板通过后才分批扩展其余五场景，稳定版目标为至少 70 岗位样例与 24 工作流样例，离线与真实执行覆盖分列。

## 架构决策

- 采用“版本化工作流目录 + 当前场景完整可编辑角色配置 + 规划快照”。场景目录定义稳定角色 ID、职责、提示词、规则、技能、保守权限默认值和建议阶段；设置保存当前展开后的 `roles`。切换场景时加载模板，对同 ID 角色只保留模型/provider/DSH session preset 等运行偏好，再由用户编辑权限和提示词。
- 规划请求和已提交计划都冻结 `workflowPresetId`、目录版本、角色配置及阶段指导。新计划只能使用该快照里的角色；旧计划按已登记的所有目录 ID 回放。模板迭代时保留旧目录版本和角色 ID；活跃规划或计划期间禁止修改工作区、场景、Worker 提示或权限。
- `settings.workflowPresetId` 专指业务工作流；每个 `role.presetId` 仍专指 DSH 会话所用模型/执行预设，二者不可混用。
- 已核实底座 `roleSessions` 接受稳定动态 `roleId`，格式为 `[A-Za-z0-9][A-Za-z0-9_.-]{0,127}`。各场景使用全局唯一的小写 slug；Router 永远不进入 Worker 目录，仍为 read-only 且 `writeScopes: []`。
- 比较过“复制可编辑角色配置”和“稀疏覆盖 + 修订管理”两种结构。选择完整展开配置并冻结计划快照，因其更容易验证权限和执行上下文；暂不引入每场景覆盖合并与修订回滚系统，避免为未提出的功能增加持久化复杂度。
- 统一使用一套数据驱动 runtime、settings editor 和 RPC；六种场景只提供声明式角色与阶段目录，不各自复制编排实现。

## 工作流预设

发布首版包含：

1. `software-it`：产品/需求策划、技术架构、开发、代码评审、测试、发布。
2. `game-development`：游戏策划、玩法/系统设计、玩法开发、引擎集成、游戏测试、性能分析。
3. `video-editing`：制片/编排、脚本与分镜、剪辑、动效、音频后期、成片质检。
4. `teaching-learning`：课程设计、教学材料、辅导、练习设计、学习评估。
5. `reverse-engineering`：范围分析、静态分析、动态分析、协议分析、可复现验证、报告；模板强调授权范围与证据留存。
6. `cybersecurity`：授权范围、资产梳理、威胁建模、漏洞验证、修复工程、安全报告；默认只读，需显式配置写权限并保留人工审批。

每个角色默认 `read` 且无写范围；写入必须由用户显式配置有效的 repo-relative `writeScopes`。每个预设阶段图提供 Router 的建议起点，Router 仍按具体目标生成实际 DAG。

## 步骤与验收

1. **工作流目录**：新增六套版本化角色/阶段模板。验收：`node --test --test-isolation=none test/role-presets.test.mjs` 覆盖 ID 唯一性、模板完整性、Router 排除、默认权限、阶段依赖和未知目录拒绝。
2. **设置迁移**：schema v2 支持 v1→v2 幂等迁移、当前场景选择、动态角色数量与唯一 ID 校验；保留旧 provider/model/session preset、prompt、rules、skills 和 scopes。旧 planner/implementer/tester 映射到 `software-it` 的兼容 ID；损坏、重复或未知角色配置必须显式报错并保持源文件不变，不静默覆盖。验收：`node --test --test-isolation=none test/config.test.mjs` 覆盖合法迁移、重复迁移、字段保留、冲突/损坏失败和 Router 只读。
3. **快照与事件**：计划保存 `workflowPresetId`、模板版本及有效角色快照；新计划按快照验证角色，journal 回放兼容旧格式与所有保留目录 ID。验收：`node --test --test-isolation=none test/domain.test.mjs test/journal.test.mjs` 覆盖旧 journal fixture、目录版本变化后回放、切换当前场景不改变既有计划快照。
4. **派发与锁定**：移除 adapter/runtime 固定角色假设；按当前角色配置管理长期 roleSessions，按计划快照派发，活动计划期间锁定场景与所有执行配置。维持全局最多一个活跃节点。验收：`node --test --test-isolation=none test/adapter.test.mjs test/orchestrator.test.mjs` 覆盖自定义 roleId、重启恢复、requestId 幂等、prompt/权限快照、设置锁和单活跃任务。
5. **RPC 合约**：统一 `settings/get` 合约，返回规范化 settings、provider/model preset 元数据和 `rolePresets` 目录；客户端与服务端使用同一结构。验收：`node --test --test-isolation=none test/rpc.test.mjs` 覆盖真实 endpoint 回包字段、字段校验和审批身份。
6. **界面**：更新 UI 支持选择工作流、编辑当前角色、配置权限、查看建议阶段与门禁；用当前会话来源完成审批和恢复。验收：`node test/client.test.mjs`；Browser Skill 可用时运行 1440px/390px、键盘焦点、标签、触控尺寸和无横向溢出。若不可用，记录阻断证据并运行不依赖浏览器的响应式 token/标签/操作禁用检查，不伪称截图验收通过。
7. **入口和交付物**：接通 DSH tools、RPC、插件生命周期及 package files；补 README、CHANGELOG、MIT LICENSE 和确定性 demo。验收：`node --test --test-isolation=none test/plugin.test.mjs test/tools.test.mjs`；`node scripts/demo.mjs --scenario all` 为六种模板输出可核验的计划/角色/产物/门禁摘要；静态 package file checker 确认所有导入文件均被包含。
8. **发布核验**：先通过指定协调会话处理同砚包的 `session-api.js`/`role-sessions.js` 白名单，再核实底座发布包确实包含文件；经纬包移除 `private` 后执行 `npm pack --dry-run`、本地离线安装和入口加载冒烟。跑全套测试、静态检查和独立复核；有真实依赖阻断时标为未完成，不称发布就绪。最终 `git status --short` 仅含经纬交付文件；不发布、不推送。

## 最终审批闭环补充计划

已核实：`requireFinalApproval` 已进入设置验证和编辑界面，但 runtime 只把它复制进 configuration lock 比较，从未以此驱动计划状态；无门禁终点会直接完成。新增 `awaitingFinalApproval` 作为唯一等待状态；最终 approve 转 `completed`，reject 转 `cancelled`。策略在 planning.requested 冻结并随计划持久化；旧请求和旧计划缺字段默认关闭。最终决定单独追加 journal 事件并存入 `finalApprovalDecisions`，其 ID 不可跨初审阶段复用；同一计划/阶段重复同一 owner 决策即使客户端重试生成了新 UUID 也安全返回，反向决定冲突拒绝。计划 owner 仍限创建请求的主会话，不提供管理员接管或 owner 转移；这是现有 owner-only 边界的延续。缺少 `phase` 的旧版决策调用只按初审兼容，最终审批必须明确发送 `final`；runtime 在幂等返回前也检查跨阶段 decisionId 冲突。

1. **冻结策略**：规划请求事件持久化 `requireFinalApproval`，提交计划由请求值写入计划；旧请求重放补 false。验收：领域测试证明重复 request 的策略冲突被拒绝、Router 无法覆盖设置且旧请求迁移默认关闭。
2. **持久化状态**：无门禁终点及所有门禁通过时，策略开启的计划转入 `awaitingFinalApproval`；仅计划所属主会话可作最终 approve/reject，拒绝转 `cancelled`。验收：领域测试覆盖节点 result、任务 completed、gate result 三条路径，跨阶段决策 ID 冲突、同 ID 重放和 owner 拒绝。
3. **界面与锁**：UI 展示最终审批状态和 owner 操作；未决状态重启后继续锁定设置且不自动派发。复用现有 `plan/decision` RPC，但 payload 显式携带 `phase=initial|final`，拒绝确认时冻结打开确认时的阶段，runtime 不从后续状态推断旧请求的阶段。验收：客户端交互测试和编排重启/锁定/延迟初审重试测试通过。
4. **回归与整合**：运行全套测试、演示和 package file checker；更新本文件与 `PROGRESS.md`。验收：`node --test --test-isolation=none test/*.test.mjs` 全通过，无审批测试跳过。

## UI 方向

- 用途：开发者查看并推进多角色交付；语气克制、清晰，突出阻塞与审批。
- 记忆点：像经纬图一样用一条细路线连接任务节点，当前节点用朱红标记，门禁结果沿路线落点。
- 字体：标题用宋体类衬线栈，正文用系统无衬线；字号按 16/18/22/28/36px 五档。
- 色彩：墨绿黑 `#1E2926`、纸白 `#F4F0E7`、石灰 `#65706A`、海松绿 `#27675F`、朱砂 `#B44A34`、纸线 `#D9D3C7`。
- 间距以 8px 为基数；圆角用 6px/14px；只用一层轻微阴影；键盘焦点清晰、触控高度至少 44px、窄屏不横向溢出。

## 已核对边界与待办

- 目标目录 `dsh-jingwei` 是无 remote 的嵌套仓库；父目录有其他工作，不整理或提交父仓库内容。
- `dsh-session-collab` 的 `roleSessions.ensure/restore` 和 `taskEvents.replay` 已通过 sessionApi v1 暴露；底座复核没有代码阻塞，但发布 `package.json` 的 `files` 白名单遗漏 `session-api.js`、`role-sessions.js`。经纬仓库不得直接修该受保护文件；协调结果是打包和发布核验的前置门槛。
- 经纬 RPC `settings/get` 当前回传与客户端读取形状不一致；场景目录接入时须一起修复，并用 focused test 锁定契约。
- Browser Skill daemon 的锁文件访问被拒，Playwright 未安装；UI 双视口、键盘和触控尺寸目前尚未实测，不尝试换路径规避。
- `package.json` 当前 `private: true`，还需移除并完成包内容核验；之前 `npm pack --dry-run` 曾因 npm cache `EPERM` 失败，不能把该检查标成通过。
- Runtime 代码和 orchestrator 测试已由根会话独立验证：`node --check runtime.js` 通过，`test/orchestrator.test.mjs` 7/7；原代理两次未回传总结，根会话负责后续复核和整合。
