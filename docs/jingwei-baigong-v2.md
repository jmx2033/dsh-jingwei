# 百工实施手册｜六套工作流、35 个岗位、技能与验收

对应 [经纬 1384c5b43529 的工作流目录](https://github.com/jmx2033/dsh-jingwei/blob/1384c5b435298d0acec89a86182121b1521094ecab088e3e599cde46569d3162/role-presets/index.js)。下面的岗位 ID、建议阶段、前置依赖、模板产物和门禁来自本次运行导出的 v1 目录。`jw-` 技能、步骤、负例和授权策略为设计稿，尚未安装。阅读顺序建议从第一条软件研发开始，先验证一个岗位，再验证完整交接。

## A　如何用现有百工页面做小规模试点

1. 先用独立测试工作区。保存当前设置副本，确认没有未完成计划。Provider 与 Model 默认均留空沿用现有预设，手工指定时成对填写。Preset 默认 `dsh-stack`，先验证目标宿主确有该预设。
2. 保留已有 System prompt 与基础 Rules。若角色指令与 Router 重叠，把 planner 的末句调整为“提出带输入、产物与验收编号的拆解建议。不得修改执行计划或另行派发。”在每个角色的提示末尾追加对应表格的输入、方法、证据。Rules 逐条写禁止事项与停止条件。
3. 当前 Skills 每行是一条传递给模型的文字。试点用简短的操作要求，避免只填一个未知名称。未来支持索引后再把这类说明绑定到正式技能包。列出的每项名称是建议内部 ID，没有对应的已安装能力声明。
4. 所有角色保持默认 read 和空范围。写入用例才给实现角色明确的仓库相对目录，审批前检查摘要。表内的产物既可用只读结构化结果表达，也可能需要受控写入，先确定交付形态。仓库未配置的命令不得被临时技能自动加入绳墨。
5. 角色职责、输入和结果都能在会话记录与结果中核对后，再接工作流。点开“角色会话”确认实际接收者，并记录预设、真实技能可用性和实际证据。更改工作流前检查会被模板重置的字段。

### 可直接试填的软件评审示例

| 页面字段 | 推荐内容 |
|---|---|
| 角色 | reviewer，代码评审员 |
| System prompt 补充 | 基于指定变更集和验收编号逐项评审。报告影响、证据位置、置信度和修复建议。材料不足时列出缺口。只给评审意见，审批由原主会话决定。 |
| Rules 第 1 行 | 不编辑项目，不代替实现者修复，不确认未经验证的测试结果。 |
| Rules 第 2 行 | 无变更集或版本不一致时报告缺失，禁止以旧结果放行。 |
| Skills 第 1 行 | 将每项需求编号映射到实际改动、测试证据及未覆盖的边界。 |
| Skills 第 2 行 | 逐项给出文件位置、影响、证据与复验方法，把建议和阻断项分开。 |
| Access mode 与 Write scopes | read，范围留空 |

**正式技能包示例**　建议在经纬仓内先维护 `skills/jw-diff-review/SKILL.md`、`references/rubric.md`、`examples/`。以下字段只示意文档入口。经纬自己的版本和许可信息单独放本地索引，避免把未支持字段直接塞给同砚。

```markdown
---
name: jw-diff-review
description: 针对已定位的变更集，按验收编号生成只读评审意见，列出证据与未决风险。
---

# 代码评审

1. 确认基准版本、候选版本和变更集一致。缺任一项时说明影响。
2. 用验收编号核对正常、失败和恢复路径。读取 references/rubric.md 中的评分准则。
3. 每条发现给出影响、位置、证据、建议与复验方式。证据不足就标注待核实。
4. 返回摘要、报告引用、已执行的检查与未决项。不要修改文件或代替人批准。
```

索引建议保存 id、version、entry、source、license、files、digest、requires、appliesTo、required。摘要覆盖入口、引用和模板的实际内容及相对路径。可执行脚本、联网和外部连接默认不启用。每次修改重新计算摘要，审批后禁止自动跟随同名新文件。新增目录时同时核对 package.json、scripts/check-package-files.mjs、离线安装后的相对路径和缺文件报错。

### 可验证的结果示例

下面是虚构的负例，用现有结果字段表达“评审材料不足”。在没有门禁的旧流程里，它本身不能保证停止调度。样板计划应配明确的评审门禁与补证流程。

```json
{
  "summary": "AC-02 缺少正常导入的回归证据，暂无法判断。",
  "changedFiles": [],
  "openIssues": ["需要与变更集版本一致的测试回执"],
  "artifacts": [
    {
      "id": "review-note",
      "kind": "note",
      "title": "AC-02 复核记录",
      "description": "现有材料只覆盖空文件场景"
    }
  ],
  "checks": [
    {"name": "AC-02", "status": "unknown", "summary": "未收到实际结果"}
  ]
}
```

## B　岗位与交接

每个工作流先列实际模板，再列建议技能。沿用当前 16 个 human、19 个 review 模板门禁。表中“建议评审”引自 reviewerRoleId，并不代表自动启动额外 Worker。模板中的 final 名称或 decision 配置不能替代计划级最终审批。表内顺序按模板阶段，教学工作流按实际依赖先出练习再辅导。

所有角色共享三条交付规则。第一，每条结论注明证据来源或标注推测。第二，未运行的检查写 skipped 或 unknown。第三，输入缺失、版本不符、授权不足时报告停止原因与补齐条件。不同工作流的专门技能如下。

### B1　软件研发　`software-it`

**样板任务**　离线导入空文件提示。只给 implementer 授权 src/import、test/import。先用手工评审。实际配置可执行文件和固定 argv 后再开命令门禁。

| 建议阶段 ID | 角色 | 直接前置 | 模板产物 | 模板门禁 |
|---|---|---|---|---|
| `software-plan` | 产品与需求策划 | 起点 | 目标与约束清单、可验收 DAG 计划 | 人工 · 计划人工审批 |
| `software-architecture` | 技术架构师 | software-plan | 技术方案、兼容与回滚说明 | 建议评审 · 代码评审员 |
| `software-implementation` | 实现工程师 | software-architecture | 代码变更、实现检查记录 | 建议评审 · 代码评审员 |
| `software-review` | 代码评审员 | software-implementation | 评审意见、风险清单 | 建议评审 · 测试与验收工程师 |
| `software-test` | 测试与验收工程师 | software-implementation、software-review | 测试结果、回归与边界证据 | 人工 · 验收人工确认 |
| `software-release` | 发布准备负责人 | software-test | 发布清单、变更说明、回滚方案 | 人工 · 最终交付人工审批 |

| 角色 ID | 建议技能 ID | 输入 | 核心操作 | 最低验收 |
|---|---|---|---|---|
| `planner` | `jw-acceptance-map` | 用户目标、约束、已有行为 | 拆成可观察的 Given / When / Then，给需求编号，标出未知项 | 每项验收都指向一个节点或待确认问题，不另发计划 |
| `architect` | `jw-change-design` | 需求编号、仓库边界、旧配置 | 对比最小改动与替代方案，画出数据流和迁移边界 | 说明旧版本读取新数据时怎么办，明确回滚前提 |
| `implementer` | `jw-scoped-patch` | 已批方案、允许路径、基线提交 | 先定位最小样例，再交付补丁、改动清单与检查结果 | 每个改动文件在授权范围内。无写权限时只交候选补丁 |
| `reviewer` | `jw-diff-review` | 变更集、需求编号、测试证据 | 逐项比对行为差异，按影响给出位置、证据及修复建议 | 抽取一项结论能定位到相同提交和文件，未验证项单列 |
| `tester` | `jw-verification-matrix` | 需求、变更集、评审结论 | 覆盖正常、边界、失败和恢复，记录环境及命令结果 | 必过项有实际记录，失败和跳过均不能算通过 |
| `release-manager` | `jw-release-readiness` | 构建候选、验收记录、未决问题 | 核对清单、摘要、兼容范围、升级与回退说明 | 干净目录可重建候选，发布动作留给 owner |

**负例**　必需的正常输入回归报告缺失时不能宣称验收完成。

### B2　游戏开发　`game-development`

**样板任务**　固定种子的单场景玩法切片。引擎版本与目标平台明确后，仅对玩法模块或样例场景单独授权。引擎导入缓存和共享设置不要隐式纳入。

| 建议阶段 ID | 角色 | 直接前置 | 模板产物 | 模板门禁 |
|---|---|---|---|---|
| `game-scope` | 游戏制作策划 | 起点 | 制作范围表、里程碑 DAG | 人工 · 制作计划人工审批 |
| `game-design` | 玩法系统设计师 | game-scope | 核心循环设计、数值与状态规则 | 建议评审 · 游戏测试工程师 |
| `game-code` | 玩法程序工程师 | game-design | 玩法代码、行为检查记录 | 建议评审 · 游戏测试工程师 |
| `game-integrate` | 引擎集成工程师 | game-code | 场景与资源集成、平台兼容记录 | 建议评审 · 性能分析师 |
| `game-test` | 游戏测试工程师 | game-integrate | 测试矩阵、缺陷复现记录 | 人工 · 游戏验收人工确认 |
| `game-performance` | 性能分析师 | game-test | 性能基线、优化建议与风险 | 人工 · 最终交付人工审批 |

| 角色 ID | 建议技能 ID | 输入 | 核心操作 | 最低验收 |
|---|---|---|---|---|
| `game-producer` | `jw-vertical-slice` | 受众、目标平台、资源、时限 | 定义一个可玩的最小切片与删减顺序 | 列明开始、核心操作、胜负或退出、目标平台 |
| `gameplay-designer` | `jw-game-state-rules` | 切片、输入设备、平衡目标 | 给出状态、触发条件、合法转换与可复验数值例子 | 从开局到结算存在完整路径，边界输入有预期 |
| `gameplay-engineer` | `jw-gameplay-logic` | 规则表、随机种子、接口 | 隔离玩法逻辑与渲染，生成可回放的输入记录 | 相同环境和种子重放时核心状态一致 |
| `engine-integrator` | `jw-scene-integration` | 逻辑交付、指定引擎版本、资源清单 | 映射场景、资源、控制和打包目标，不改共享工程设置 | 在给定版本能打开样例，没有缺失资源或未申明依赖 |
| `game-tester` | `jw-playtest-cases` | 可运行构建、输入序列、机型清单 | 记录实际操作、帧或时间点、预期、异常和复验 | 每项缺陷可定位到构建和复现条件 |
| `performance-analyst` | `jw-frame-profile` | 构建、硬件、固定场景与采样数据 | 对比帧时间分布、峰值与内存，分离加载阶段 | 附环境、样本量和测量方法。无数据只给测量计划 |

**负例**　机器性能条件不一致，要求输出差异说明，禁止直接宣称提升。

### B3　视频制作　`video-editing`

**样板任务**　30 秒自有素材短片，24 fps、720 帧。原素材保持只读，剪辑、动效、音频各有独立产出目录。两分支基于同一锁定时间线。串行执行也能测试汇合。

| 建议阶段 ID | 角色 | 直接前置 | 模板产物 | 模板门禁 |
|---|---|---|---|---|
| `video-scope` | 视频制片编排 | 起点 | 制作简报、素材与交付清单 | 人工 · 制片计划人工审批 |
| `video-script` | 脚本与分镜编导 | video-scope | 脚本、分镜表、素材需求 | 建议评审 · 视频制片编排 |
| `video-edit` | 剪辑师 | video-script | 剪辑工程、粗剪版本 | 建议评审 · 视频制片编排 |
| `video-motion` | 动效与包装设计师 | video-edit | 动效工程、字幕与包装规范 | 建议评审 · 成片质检员 |
| `video-audio` | 音频后期师 | video-edit | 混音版本、音频处理记录 | 建议评审 · 成片质检员 |
| `video-qc` | 成片质检员 | video-motion、video-audio | 质检报告、最终成片候选 | 人工 · 最终交付人工审批 |

| 角色 ID | 建议技能 ID | 输入 | 核心操作 | 最低验收 |
|---|---|---|---|---|
| `video-producer` | `jw-media-brief` | 交付渠道、片长、权利范围 | 编制素材台账、授权限制、规格和版本命名 | 未知授权素材标为不可用，有替代方案 |
| `storyboard-writer` | `jw-shot-list` | 简报、素材台账、脚本 | 为每镜头标出 ID、时长、画面、对白和素材引用 | 镜头时长合计可核对，缺镜头明确标识 |
| `video-editor` | `jw-timeline-assembly` | 分镜、代理素材、帧率 | 输出非破坏性剪辑时间线，记录帧率与入出点 | 原素材未改，时间线引用可重连，粗剪有固定版本 |
| `motion-designer` | `jw-motion-safe-area` | 粗剪版本、品牌规范、字幕稿 | 按时间码安排字幕和动效，核对边界与遮挡 | 抽样首尾帧和复杂字幕，引用同一粗剪版本 |
| `audio-post` | `jw-audio-conform` | 粗剪版本、分轨、响度要求 | 按指定规格记录混音、声道、响度与同步 | 给出实测值和规格来源，缺工具时写待实测 |
| `final-qc` | `jw-master-qc` | 画面版、音频版、字幕、交付简报 | 逐项核对时长、规格、声画同步、错帧、字幕和版权 | 两分支基线一致。未实际导出时不宣称成片完成 |

**负例**　让音频分支引用过期粗剪，质检应指出版本不一致。

### B4　教学学习　`teaching-learning`

**样板任务**　四则运算入门微课与五道分层练习。先用合成作答样本。材料和练习可在授权后写各自草稿目录。评分结果与参考答案按受众分开。

| 建议阶段 ID | 角色 | 直接前置 | 模板产物 | 模板门禁 |
|---|---|---|---|---|
| `teaching-curriculum` | 课程设计师 | 起点 | 课程地图、学习目标与依赖 | 人工 · 课程方案人工审批 |
| `teaching-materials` | 教学材料作者 | teaching-curriculum | 讲义与示例、来源清单 | 建议评审 · 课程设计师 |
| `teaching-exercises` | 练习设计师 | teaching-materials | 练习集、参考答案与评分表 | 建议评审 · 学习评估员 |
| `teaching-coaching` | 学习辅导员 | teaching-materials、teaching-exercises | 提示路径、反馈范式 | 建议评审 · 课程设计师 |
| `teaching-assessment` | 学习评估员 | teaching-exercises、teaching-coaching | 评估方案、限制与改进建议 | 人工 · 最终教学交付人工审批 |

| 角色 ID | 建议技能 ID | 输入 | 核心操作 | 最低验收 |
|---|---|---|---|---|
| `curriculum-designer` | `jw-learning-map` | 学习者背景、先备知识、时间 | 建立目标、活动和评估之间的映射 | 每个目标都对应可观测行为和评价方式 |
| `instructional-author` | `jw-lesson-authoring` | 目标图、可信材料、学习难点 | 编写概念、例题、反例和引用，统一术语 | 抽查关键事实有出处，示例可独立完成 |
| `exercise-designer` | `jw-exercise-rubric` | 讲义、目标编号、难度分布 | 编制分层题、参考解与分项评分准则 | 总分可复算，开放题有等价答案边界 |
| `learning-coach` | `jw-graduated-hints` | 练习、授权使用的作答或合成样本 | 按误区生成分级提示，先诊断再示例 | 不虚构学生表现，首级提示不直接泄露完整答案 |
| `learning-assessor` | `jw-assessment-audit` | 练习、反馈、评分规则、目标图 | 用固定样例复核评分与目标覆盖，列出量表局限 | 相同作答评分一致，未收集学习数据时不判断达成率 |

**负例**　删去一个目标对应的题目，评估必须指出未覆盖目标。

### B5　授权逆向分析　`reverse-engineering`

**样板任务**　公开格式的自有样本读写兼容报告。仅用公开规范、授权的自有格式和合成样本。原件只读，留摘要与版本。缺授权时仅整理待确认清单。

| 建议阶段 ID | 角色 | 直接前置 | 模板产物 | 模板门禁 |
|---|---|---|---|---|
| `reverse-scope` | 逆向范围分析员 | 起点 | 授权范围表、隔离与证据计划 | 人工 · 授权范围人工审批 |
| `reverse-static` | 静态分析员 | reverse-scope | 静态分析记录、样本与哈希清单 | 建议评审 · 逆向范围分析员 |
| `reverse-dynamic` | 动态分析员 | reverse-scope、reverse-static | 动态观察日志、环境与输入记录 | 建议评审 · 可复现验证员 |
| `reverse-protocol` | 协议分析员 | reverse-static、reverse-dynamic | 协议状态图、字段与限制说明 | 建议评审 · 可复现验证员 |
| `reverse-reproduce` | 可复现验证员 | reverse-dynamic、reverse-protocol | 复现步骤、证据与限制 | 人工 · 复现结果人工确认 |
| `reverse-report` | 逆向报告员 | reverse-reproduce | 分析报告、修复与披露建议 | 人工 · 最终报告人工审批 |

| 角色 ID | 建议技能 ID | 输入 | 核心操作 | 最低验收 |
|---|---|---|---|---|
| `reverse-scope-analyst` | `jw-format-scope` | 自有公开格式、授权记录、离线样本 | 界定兼容性问题、许可限制、脱敏和停止条件 | 来源不明或范围不清时停止并请求确认 |
| `static-analyst` | `jw-format-inventory` | 公开格式文档、合成文件、版本信息 | 整理头部标识、公开字段说明、样本摘要和出处 | 每行注明来源，区分文档事实、样本观察和猜测 |
| `dynamic-analyst` | `jw-fixture-observation` | 自有解析器、合成输入、预先批准的样例结果 | 记录正常读写往返结果和差异，固定环境版本 | 用同一公开样本复验，未运行的观察明确标注 |
| `protocol-analyst` | `jw-schema-notes` | 已公开接口规范、正常往返样例 | 整理兼容字段、合法状态流和未定义项 | 状态与字段都能追溯文档或已给定样例 |
| `reproducibility-verifier` | `jw-roundtrip-check` | 说明书、合成样本、预期摘要 | 复核跨版本读写一致性，记录预期差异 | 固定环境能复核，反例与未知项保留 |
| `reverse-reporter` | `jw-compat-report` | 范围记录、证据和复核意见 | 编写兼容性结论、限制和修正建议 | 仅覆盖已授权问题，不携带原始敏感样本 |

**负例**　替换样本版本，复核时应指出证据指向旧样本。

### B6　网络安全　`cybersecurity`

**样板任务**　受托内部项目的既有整改跟踪报告。只读用户提供的清单、架构资料与修复记录。修复另设批准范围，禁止将敏感数据带入外发摘要。

| 建议阶段 ID | 角色 | 直接前置 | 模板产物 | 模板门禁 |
|---|---|---|---|---|
| `cyber-scope` | 安全授权范围分析员 | 起点 | 授权范围、停止条件与证据规则 | 人工 · 安全范围人工审批 |
| `cyber-assets` | 资产与暴露面梳理员 | cyber-scope | 资产清单、服务与来源记录 | 建议评审 · 安全授权范围分析员 |
| `cyber-threats` | 威胁建模员 | cyber-assets | 威胁模型、风险优先级 | 建议评审 · 安全授权范围分析员 |
| `cyber-verify` | 漏洞防御验证员 | cyber-threats | 验证记录、无害证据 | 人工 · 验证动作人工审批 |
| `cyber-remediate` | 修复工程师 | cyber-verify | 修复方案、回归验收标准 | 建议评审 · 安全报告与披露负责人 |
| `cyber-report` | 安全报告与披露负责人 | cyber-remediate | 安全报告、披露与交付建议 | 人工 · 最终安全交付人工审批 |

| 角色 ID | 建议技能 ID | 输入 | 核心操作 | 最低验收 |
|---|---|---|---|---|
| `security-scope-analyst` | `jw-review-scope` | 系统所有者授权、内部规范、允许材料 | 登记范围、责任人、停止条件和报告受众 | 缺少授权或涉及范围外系统时暂停 |
| `asset-mapper` | `jw-inventory-reconcile` | 用户提供的资产表、SBOM 和架构资料 | 对齐名称、版本、负责人和数据敏感度，标注缺失项 | 清单每行有来源，不主动发现外部目标 |
| `threat-modeler` | `jw-control-map` | 架构图、信任边界、资产清单 | 把保护目标映射到已有控制和缺口，记录缓解责任 | 结论有文档依据，区分已观察和待核查 |
| `vuln-verifier` | `jw-remediation-evidence` | 已有审计结论、公告、补丁和测试记录 | 核对适用版本与已修复证据，整理复查问题 | 无充分证据时标为待确认，禁止输出攻击步骤 |
| `remediation-engineer` | `jw-fix-plan` | 整改项、影响范围、已有回归集 | 提出最小修复、测试与回滚步骤，只在授权目录变更 | 每个整改项有责任人、验证方式和回退条件 |
| `security-reporter` | `jw-defensive-report` | 授权记录、整改证据、残余风险 | 合并脱敏摘要与内部证据索引，按受众拆分 | 外发前另批，正文不含凭据或未脱敏日志 |

**负例**　缺少补丁版本回执时，整改结论保持待核验。

## C　扩展与质量验收

| 层级 | 样例与检测方法 | 放行要求 |
|---|---|---|
| 目录 | 从 listWorkflowPresets 导出，与版本快照逐项核对 | 每个阶段指向存在的角色。依赖可排序，建议评审者存在，门禁与产物 ID 有效 |
| 技能 | 每个岗位一条成功样例和一条缺输入样例，再加禁用、重名、版本丢失、超长等公共样例 | 35 个岗位至少 70 个小样例。不得自动加权限或误称做过实测 |
| 协作 | 一次只替换一个上游产物，核对通过、缺失、过期、被驳回和重启 | 下游读到正确版本的证据。各场景至少成功、缺输入、驳回、恢复四项 |
| 评测 | 固定相同输入、模型与权限，比较原提示、补充说明、正式技能三档 | 统计有效回执、证据完整度、人工返工、耗时和失败原因。权限与审批违规一票否决 |
| 发布 | 打包安装后复测，故意拿掉一个必需技能的引用文件 | 错误能定位到路径与版本，不把旧会话的历史知识当作新技能装载成功 |

这些是拟建用例，不计入当前 109 条测试。推荐先写软件的 12 个岗位小样例和 4 个工作流样例，再扩到全量。工作流的完成率以合格回执和人工验收为口径。预览、跳过和未配置工具另列。

## D　按路线图查阅的 63 个仓库

沿用上一版的 63 个候选阅读入口，按这次落地任务重新分类。此次实测范围为经纬、同砚与临时对照副本。其余链接供设计调研，未逐个重新验证当前分支、许可或运行兼容性。无需安装这些上游框架。复用具体资源前锁定文件、提交、许可证、依赖与内容摘要。模型编排、审批与派发继续服从经纬现有边界。

首轮只建议读同砚接口、DSH 技能目录、Agent Skills 规范、Spec Kit、Superpowers、Playwright 和 fast-check 对应部分。另可查看本仓的 [同类产品比较](https://github.com/jmx2033/dsh-jingwei/blob/1384c5b435298d0acec89a86182121b1521094ecab088e3e599cde46569d3162/COMPARISON.md)，其中已说明比较证据的范围。

### R0 与 S3　宿主、长期会话及工具边界

| 仓库 | 用途 | 阅读入口 | 在经纬中的用法 |
|---|---|---|---|
| [jmx2033/dsh-session-collab](https://github.com/jmx2033/dsh-session-collab) | 同砚 | README 审查、并发、恢复章节及根目录 session-api.js、role-sessions.js | 核对 ensure、restore、replay 与 package.json 打包清单。按目标会话串行不保证跨会话互斥 |
| [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) | DSH | packages/skill/skill 与 packages/skill/skill-filesystem | 在实际 Worker 作用域验证发现、加载、不可调用、同名覆盖和禁用策略 |
| [l246804/dsh-pstack](https://github.com/l246804/dsh-pstack) | 同宿主案例 | README 的技能选择、角色模型、Agent Teams | 参考角色模型继承和选择器，避免引入第二条派发路径 |

### S1 与 S2　界面、可访问图与状态恢复

| 仓库 | 用途 | 阅读入口 | 在经纬中的用法 |
|---|---|---|---|
| [microsoft/playwright](https://github.com/microsoft/playwright) | UI | 隔离浏览器、截图、断言 | 复用同砚已有 UI 验收思路，补跨页面状态测试 |
| [xyflow/xyflow](https://github.com/xyflow/xyflow) | 图界面 | React Flow 节点、边和视口 | 先核对宿主 React、CSS 和打包限制，候选替换局部图层 |
| [dagrejs/dagre](https://github.com/dagrejs/dagre) | 排版 | 有向图分层布局 | 长标签、门禁、多入边布局。布局不决定调度顺序 |
| [statelyai/xstate](https://github.com/statelyai/xstate) | 状态模型 | 状态机、守卫、终态 | 先画合法迁移表。审批阶段与决策 ID 独立校验 |
| [temporalio/samples-typescript](https://github.com/temporalio/samples-typescript) | 恢复样例 | 信号、取消、持久执行样例 | 分开记录派发意图、回执和结果。不要求部署 Temporal |
| [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs) | 图执行 | 检查点、暂停和恢复 | 人工操作前后保存可重建状态，恢复只重放事实 |
| [openai/openai-agents-js](https://github.com/openai/openai-agents-js) | 协作 | handoff 与审批示例 | 借鉴结构化交接，保留同砚长期 Worker |
| [dubzzz/fast-check](https://github.com/dubzzz/fast-check) | 属性测试 | 模型测试和随机命令序列 | 验证最大运行数、审批单调性、同一输入重放一致 |

### B1　百工格式、岗位与软件交付

| 仓库 | 用途 | 阅读入口 | 在经纬中的用法 |
|---|---|---|---|
| [agentskills/agentskills](https://github.com/agentskills/agentskills) | 格式 | 规范和参考实现 | 校验 SKILL.md 的 name、description、引用路径，使用 jw- 前缀 |
| [ajv-validator/ajv](https://github.com/ajv-validator/ajv) | 校验 | JSON Schema 编译和错误定位 | 分别校验角色、技能索引、节点输入输出。拒绝未知执行权限字段 |
| [github/awesome-copilot](https://github.com/github/awesome-copilot) | 分类 | agents、skills、instructions | 为百工导入器建立资源类型和来源映射 |
| [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) | 岗位 | engineering、product、testing、game-development | 提炼任务边界和交付标准，去除冲突的自主调度指令 |
| [anthropics/skills](https://github.com/anthropics/skills) | 技能编写 | skills/skill-creator 与示例 | 为技能附正常、缺输入、越权三组样例。文档类技能逐项核对许可 |
| [github/spec-kit](https://github.com/github/spec-kit) | 需求 | 规格与计划模板 | 输出需求编号、未知项和验收条件。DAG 仍归 Router |
| [bmad-code-org/BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) | 角色 | 产品、架构、开发的职责与阶段交接 | 定义需求 → 架构 → 实现的输入输出 |
| [obra/superpowers](https://github.com/obra/superpowers) | 执行 | skills 下的测试驱动、系统调试、完成前验证 | 改写为单节点技能，去掉自主派发与自动提交 |
| [bmad-code-org/bmad-method-test-architecture-enterprise](https://github.com/bmad-code-org/bmad-method-test-architecture-enterprise) | 评审 | 风险测试和追踪 | 生成需求到测试证据矩阵，门禁仍由主会话决定 |
| [promptfoo/promptfoo](https://github.com/promptfoo/promptfoo) | 技能评测 | 提示词测试集与断言 | 同一任务跨模型对照，单独检查 JSON 合法与证据质量 |

### B2　其余五个内置工作流

| 仓库 | 用途 | 阅读入口 | 在经纬中的用法 |
|---|---|---|---|
| [bmad-code-org/bmad-module-game-dev-studio](https://github.com/bmad-code-org/bmad-module-game-dev-studio) | 游戏 | docs/reference/agents.md | 拆出 GDD、玩法实现、独立试玩与性能验收 |
| [godotengine/godot-demo-projects](https://github.com/godotengine/godot-demo-projects) | 游戏 | 官方演示工程 | 选固定小样例、引擎版本和验收场景 |
| [gitethanwoo/video-editing](https://github.com/gitethanwoo/video-editing) | 视频 | analyze-video-editing、video-editing | 用镜头表连接分析与剪辑，保留素材授权 |
| [remotion-dev/skills](https://github.com/remotion-dev/skills) | 视频 | 动效、预览、渲染 | 把渲染条件与成片验证分开，另核对运行许可 |
| [AcademySoftwareFoundation/OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO) | 视频 | 时间线交换 | 约定剪辑师与后期交接的轨道、时间基和素材引用 |
| [FFmpeg/FFmpeg](https://github.com/FFmpeg/FFmpeg) | 视频 | 媒体处理和元数据工具 | 以受控参数模板验收时长、分辨率和音轨 |
| [GarethManning/education-agent-skills](https://github.com/GarethManning/education-agent-skills) | 教学 | skills 下的教学设计、评价量规 | 教师与学习者隔离，验收学生端不会读到答案 |
| [kaitai-io/kaitai_struct_formats](https://github.com/kaitai-io/kaitai_struct_formats) | 授权分析 | 公开格式描述与每文件 meta/license | 仅以自有或公开样本做格式说明与证据追踪 |
| [kaitai-io/kaitai_struct_webide](https://github.com/kaitai-io/kaitai_struct_webide) | 授权分析 | 结构可视化 | 借鉴字段与证据位置联动 |
| [OWASP/threat-dragon](https://github.com/OWASP/threat-dragon) | 网络安全 | 威胁模型 | 输出信任边界、风险、缓解措施和责任人 |
| [OWASP/ASVS](https://github.com/OWASP/ASVS) | 网络安全 | 版本化安全要求 | 生成控制项与修复验收证据映射 |
| [CycloneDX/cyclonedx-node-npm](https://github.com/CycloneDX/cyclonedx-node-npm) | 网络安全 | npm 组件清单 | 以插件制品为样例，核对直接与传递依赖 |
| [trailofbits/skills](https://github.com/trailofbits/skills) | 网络安全 | 防御性审查文档结构 | 选择代码上下文与整改报告模板，按文件核对授权 |

### R1　包、版本与观测

| 仓库 | 用途 | 阅读入口 | 在经纬中的用法 |
|---|---|---|---|
| [publint/publint](https://github.com/publint/publint) | 发布 | 包入口和元数据检查 | 补充 npm pack 内容检查，另测 Cordis 加载 |
| [changesets/changesets](https://github.com/changesets/changesets) | 版本 | 变更记录与多包版本管理 | 维护同砚、经纬、资源包兼容矩阵 |
| [open-telemetry/opentelemetry-js](https://github.com/open-telemetry/opentelemetry-js) | 观测 | 追踪和指标 | 关联 plan、node、attempt，默认不记录对话正文 |

### 首批新增方向与产品拓展

| 仓库 | 用途 | 阅读入口 | 在经纬中的用法 |
|---|---|---|---|
| [zotero/zotero](https://github.com/zotero/zotero) | 科研 | 文献条目与附件 | 检索到引文之间保留来源 |
| [citation-style-language/styles](https://github.com/citation-style-language/styles) | 科研 | 引用样式 | 将引用格式检查与来源真实性检查分开 |
| [duckdb/duckdb](https://github.com/duckdb/duckdb) | 数据 | 本地分析 | 对固定数据集自动复算 |
| [apache/echarts](https://github.com/apache/echarts) | 数据 | 图表配置 | 图表值与查询结果对账 |
| [jupyterlab/jupyterlab](https://github.com/jupyterlab/jupyterlab) | 科研与数据 | Notebook 工作区 | 保存环境和可复核分析记录 |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | 办公 | 文档提取 | 保留原文定位和转换损失说明 |
| [marp-team/marp-cli](https://github.com/marp-team/marp-cli) | 办公 | Markdown 演示稿生成 | 渲染后逐页验收 |
| [prometheus/prometheus](https://github.com/prometheus/prometheus) | 运维 | 监测指标和规则 | 生成只读诊断报告，变更另设审批 |
| [penpot/penpot](https://github.com/penpot/penpot) | 产品设计 | 原型与协作 | 设计交付物绑定到需求编号 |
| [storybookjs/storybook](https://github.com/storybookjs/storybook) | 产品设计 | 组件状态样例 | 设计规范转为可验收的组件状态 |
| [mlflow/mlflow](https://github.com/mlflow/mlflow) | AI | 实验记录 | 固化评测集、模型和指标版本 |
| [langfuse/langfuse](https://github.com/langfuse/langfuse) | AI | 追踪与评测 | 比较不同角色提示词的效果和成本 |
| [microsoft/graphrag](https://github.com/microsoft/graphrag) | 知识库 | 索引与查询分离 | 验证检索出处，隔离跨计划数据 |

### 后续行业调研

| 仓库 | 用途 | 阅读入口 | 在经纬中的用法 |
|---|---|---|---|
| [inkle/ink](https://github.com/inkle/ink) | 文学与游戏 | 分支叙事 | 剧情状态与连贯性检查 |
| [tryghost/ghost](https://github.com/tryghost/ghost) | 内容运营 | 编辑与发布 | 草稿和发布审批分离 |
| [n8n-io/n8n](https://github.com/n8n-io/n8n) | 自动化 | 工作流编辑与连接器 | 仅研究交互，核对许可后再考虑复用 |
| [zephyrproject-rtos/zephyr](https://github.com/zephyrproject-rtos/zephyr) | 嵌入式 | 示例与测试 | 明确目标板、构建与实机证据 |
| [KDE/krita](https://github.com/KDE/krita) | 视觉设计 | 绘画工作流 | 定义图层、尺寸、导出规范 |
| [blender/blender](https://github.com/blender/blender) | 三维动画 | 场景与渲染 | 镜头、资产依赖、帧范围交接 |
| [metabase/metabase](https://github.com/metabase/metabase) | 商业分析 | 指标与看板 | 指标口径、结论与数据来源绑定 |
| [weblateorg/weblate](https://github.com/weblateorg/weblate) | 本地化 | 翻译审校 | 术语、占位符、漏译检查 |
| [audacity/audacity](https://github.com/audacity/audacity) | 音频 | 多轨编辑 | 约定工程轨道和交付规格 |
| [actualbudget/actual](https://github.com/actualbudget/actual) | 财务 | 预算与对账 | 用合成数据验证收支一致性 |
| [accordproject/template-archive](https://github.com/accordproject/template-archive) | 法务 | 历史合同模板 | 仅参考字段设计，条款交专业人士复核 |
| [medusajs/medusa](https://github.com/medusajs/medusa) | 电商 | 商品与订单模型 | 拆分运营角色和授权动作 |
| [frappe/hrms](https://github.com/frappe/hrms) | 人力资源 | 人事流程 | 使用匿名样例和最小数据权限 |

**进一步阅读**　[DSH 技能服务](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill/README.md) · [技能文件发现](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) · [Agent Skills 规范](https://agentskills.io/specification) · [游戏岗位样例](https://github.com/bmad-code-org/bmad-module-game-dev-studio/blob/main/docs/reference/agents.md) · [教育材料许可入口](https://github.com/GarethManning/education-agent-skills/blob/main/LICENSE)
