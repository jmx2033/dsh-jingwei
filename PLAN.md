# 同砚·经纬发布候选实施计划

## 目标

在 `D:\dsh-plugins\dsh-jingwei` 完成可实际集成、发布准备质量的经纬插件：可恢复 DAG 编排、只读 Router、全局单活跃 Worker、多场景角色分工预设、门禁与人工审批、独立 UI/RPC、演示、文档和完整核验。用户已明确授权把当前基线及各阶段复审通过的检查点推送至已配置 GitHub `origin/main`；不发布npm包。

不得直接修改 `D:\dsh-plugins\dsh-session-collab`；必要的底座改动通过用户指定的协调会话处理。

## 三阶段增量路线（2026-12-18）

每阶段按“实现 → 本地真实回归 → 独立只读复审 → 修复复验 → 提交并推送 origin/main”推进；下一阶段以前一阶段审查通过为前置。不得重启当前DSH宿主，UI本地 fixture 结果要与真实宿主验证明确区分。

1. **工作台、待办收件箱和页签图标**：三个工作区页签加一套统一的内联线性SVG（经纬图、百工、绳墨），文字标签仍作为可访问名称。将现有计划列表增强为带搜索和状态筛选的工作台，突出待审批、待门禁、受阻及执行中项目，并可切回历史项目。为计数说明定义边界：`lastSeq` 是经纬本地 journal 全局序号，`taskEventCursor` 是同砚外部任务事件源游标；相同数值不代表同一统计。提供经纬事件只读明细，基于 journal 原有 `readAfter(after, limit)` 游标分页（每页最多100条），仅返回当前主会话名下计划/请求的脱敏概要，不回传原始 Router/Worker payload。验收：客户端行为测试、owner隔离/RPC分页测试、journal边界测试、全套测试/demo/package check；离线fixture在桌面/手机检索筛选与事件分页可用且无横溢；独立复核无阻断后推送本阶段检查点。
2. **计划可视化与修订**：绘制可访问的依赖 DAG（含失败/阻塞/关键路径线索）；仅在初次审批前开放修订，改动后重新做 DAG/角色/门禁校验，增加递增版本和修订摘要并再次等待 owner 审批。进入审批后任何编辑都拒绝，已有节点状态、执行快照和决策不被静默重写。验收：领域/Journaling迁移与重启回放、权限owner测试、桌面/手机交互、独立复核。
3. **受控并行**：保持默认并行度为1；探索可配置上限前先实现写范围冲突识别与隔离策略。可并行写入的任务必须各自拥有独立 worktree；重叠路径拒绝或串行，崩溃/未知派发状态不重复派发，取消/回收有 owner 确认与可恢复 journal 记录。验收：竞争派发、多节点崩溃/重启、文件冲突隔离、设置迁移和全量独立复核；若无法证明 worktree 生命周期安全则保留串行，不开启并行。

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
