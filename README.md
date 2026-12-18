# 同砚·经纬（dsh-jingwei）

经纬为同砚提供多角色、依赖感知的交付编排。Router 只负责规划和汇总；经纬持久化计划与节点状态，并把就绪节点按全局串行队列交给长期 Worker。计划审批、人工门禁和恢复操作通过经纬 UI 完成。

## 运行要求

- DeepSeek Harness / DSH 插件宿主，Node.js 20 或更高版本。
- 已启用并先于经纬加载的 `dsh-session-collab`，且提供 `sessionApi` v1：`roleSessions.ensure/restore` 与 `taskEvents.replay`。
- Worker 执行所需的 DSH 会话预设和仓库工作区。

经纬图使用宿主 `conversation.view` 槽，当前顺序为编队 `30` → 经纬图 `38` → 同砚 `39`（order 升序）。编队仅在 `dsh-context` 设置为显示时注册；隐藏编队时经纬仍排在同砚之前。

经纬启动时会验证底座契约；如果 session API 版本不兼容，插件会将错误留在启动状态与日志中，不会静默降级为无持久化派发。

## 工作流

内置六套版本化工作流：

- `software-it`：需求、架构、实现、评审、测试、发布准备。
- `game-development`：制作策划、玩法设计与开发、引擎集成、测试和性能分析。
- `video-editing`：制片、脚本分镜、剪辑、动效、音频后期和成片质检。
- `teaching-learning`：课程设计、教学材料、练习、辅导和学习评估。
- `reverse-engineering`：范围分析、静态与动态分析、协议分析、复现和报告。
- `cybersecurity`：授权范围、资产清单、威胁建模、验证、修复与安全报告。

每个工作流给 Router 提供角色目录和建议阶段图。Router 按具体目标生成 DAG；提交时经纬会把计划绑定到该次请求的角色与阶段快照。之后修改设置不会改变已有计划的节点角色或其派发权限。

计划详情中的“角色会话”列出快照提供的协作者会话。宿主提供 `uiWorkspace.openSession` 时，可以逐条打开对应对话；宿主不具备该能力时按钮会禁用并解释原因；缺少会话 ID 的条目不提供跳转操作。

角色默认 `read`，写入范围为空。需要写入时，应只给对应角色配置明确的仓库相对 `writeScopes`。Router 始终只读。全局最多运行一个 Worker 节点。

## 审批与绳墨

- 计划默认需要人工审批；最终交付默认需要再次审批。两种决策都绑定创建请求的主会话；最终审批状态会在重启后保持等待并锁定执行设置。
- 当前没有 owner 转交或管理员接管机制；如果原始主会话无法再访问，计划将继续等待该会话审批。
- 初次审批与最终交付审批使用显式阶段标记；旧客户端省略阶段时按初审处理，延迟到达的初审请求不会被解释为最终交付决定。
- 人工门禁与评审门禁由当前主会话的 UI 决策。
- 命令检查只能调用设置中明确列出的可执行文件和参数；每条命令以 argv 运行，不经 shell，并受仓库内工作目录、超时与输出长度约束。
- 规划请求或未完成计划存在时，所有影响执行的设置都会锁定。设置页无法读取锁状态时会关闭编辑，直到重试成功。
- 被中断且派发状态不明的节点不会自动重复派发；必须由计划所属者确认协作者已停止后恢复。

## 本地数据

默认文件位于：

```text
$DSH_HOME/.dsh/dsh-jingwei/settings.json
$DSH_HOME/.dsh/dsh-jingwei/journal.jsonl
```

未设置 `DSH_HOME` 时使用 Windows `USERPROFILE` 或系统 home。插件配置可通过 `settingsFile` 和 `journalFile` 指定绝对路径。Journal 追加事件，重启时按序重放；末尾不完整行会被恢复处理，完整但无效的事件会令初始化失败并保留原始文件供排查。

## 开发与核验

在插件目录运行：

```powershell
node --test --test-isolation=none test/*.test.mjs
node scripts/check-package-files.mjs
node scripts/demo.mjs --scenario all
```

演示脚本输出六种工作流的确定性、未执行计划预览，包含节点角色、依赖、验收条件和门禁，不会调用模型、运行命令或写仓库。

Node 的隔离测试 runner 在部分 Windows 沙箱环境会因子进程权限报 `EPERM`；这种情况下使用上述单进程隔离关闭的命令，并如实记录输出。

## 包装说明

`package.json` 的 `files` 白名单覆盖插件运行模块、客户端界面、工作流目录、演示脚本和交付文档。经纬依赖的同砚底座发布包也必须包含 `session-api.js` 与 `role-sessions.js`；如果底座包清单没有这两个文件，安装经纬后无法完成启动校验。发布前应先验证底座制品和经纬本地包内容，再按宿主流程安装。
