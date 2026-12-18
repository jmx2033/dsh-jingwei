import { randomUUID } from 'node:crypto'

const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true }
const text = { type: 'string' }
const stringList = { type: 'array', items: text }
const anyObject = { type: 'object', additionalProperties: true }

function object(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

const artifactSchema = object({
  id: text,
  kind: text,
  title: text,
  path: text,
  url: text,
  commit: text,
  sha256: text,
  description: text,
  producerNodeId: text,
  metadata: anyObject,
}, ['kind'])

const gateSchema = object({
  id: text,
  name: text,
  type: { type: 'string', enum: ['command', 'review', 'human'] },
  required: { type: 'boolean' },
  config: anyObject,
  status: { type: 'string', enum: ['pending', 'running', 'passed', 'failed', 'awaitingHuman', 'approved', 'rejected', 'skipped'] },
  evidence: text,
}, ['id', 'type'])

const nodeSchema = object({
  id: text,
  title: text,
  description: text,
  roleId: { type: 'string', description: '必须是当前工作流角色配置中的 Worker roleId；由 runtime 按该配置核验。' },
  dependsOn: stringList,
  inputArtifacts: { type: 'array', items: artifactSchema },
  outputContract: text,
  acceptance: { type: 'array', items: text, minItems: 1, maxItems: 50 },
  gates: { type: 'array', items: gateSchema },
  status: { type: 'string', enum: ['planned', 'waitingDeps', 'ready', 'queued', 'running', 'awaitingGate', 'rework', 'blocked', 'done', 'cancelled'] },
  attempt: { type: 'integer', minimum: 0 },
  workerSessionId: text,
  collabTaskId: text,
  dispatchIntent: { oneOf: [object({ attempt: { type: 'integer' }, requestId: text, workerSessionId: text, at: text }, ['attempt', 'workerSessionId', 'at']), { type: 'null' }] },
  result: object({ summary: text, changedFiles: stringList, openIssues: stringList, artifacts: { type: 'array', items: artifactSchema }, checks: { type: 'array', items: anyObject }, lateResult: { type: 'boolean' } }),
  progress: { type: 'array', items: object({ at: text, phase: text, summary: text }, ['at', 'phase', 'summary']) },
}, ['title', 'roleId', 'acceptance'])

const planSchema = object({
  id: text,
  title: text,
  goal: text,
  repoPath: text,
  status: { type: 'string', enum: ['draft', 'awaitingApproval', 'active', 'awaitingFinalApproval', 'blocked', 'completed', 'cancelled'] },
  version: { type: 'integer', minimum: 1 },
  createdAt: text,
  updatedAt: text,
  routerSessionId: text,
  requestId: text,
  requestOwnerSessionId: text,
  baseTaskId: text,
  nodes: { type: 'array', items: nodeSchema, minItems: 1, maxItems: 100 },
}, ['title', 'goal', 'repoPath', 'nodes'])

const definitions = [
  {
    name: 'jingwei_start',
    description: '在当前工作流角色配置中使用只读 Router 规划目标；requestId 可作为幂等键，省略时由本地生成 UUID。',
    parameters: object({
      goal: { ...text, description: '希望经纬拆解并安排的目标。' },
      requestId: { ...text, description: '可选稳定幂等键；省略时本地生成并原样保存 UUID。' },
    }, ['goal']),
  },
  {
    name: 'jingwei_submit_plan',
    description: '把计划提交给经纬 runtime 核验；节点 roleId 必须属于当前工作流角色配置。授权由 runtime 校验；此工具不审批计划。',
    parameters: object({
      requestId: { ...text, description: '对应 jingwei_start 返回的请求编号。' },
      plan: { ...planSchema, description: 'Router 提交的经纬计划对象。' },
    }, ['requestId', 'plan']),
  },
  {
    name: 'jingwei_status',
    description: '查看当前执行会话可见的经纬状态；节点角色来自当前工作流角色配置。计划审批、最终交付审批、人工门禁决策与节点恢复只通过已核验的人类 UI RPC。',
    parameters: object({}),
  },
]

function execAgentId(exec) {
  const id = exec?.agent?.id
  if (typeof id !== 'string' || id.length > 256 || !/^session-[\w.-]{1,248}$/.test(id)) {
    throw new TypeError('a verified exec.agent.id is required')
  }
  return id
}

function register(ctx, runtime, definition, isDisposed) {
  return ctx.tools.register({
    ...definition,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      await runtime.ready
      if (isDisposed()) throw new Error('jingwei tools have been disposed')
      const sourceSessionId = execAgentId(exec)
      switch (definition.name) {
        case 'jingwei_start': {
          const requestId = args.requestId === undefined ? randomUUID() : args.requestId
          return runtime.requestPlan({ requestId, goal: args.goal }, exec)
        }
        case 'jingwei_submit_plan':
          return runtime.submitPlan({ requestId: args.requestId, plan: args.plan }, exec)
        case 'jingwei_status':
          return runtime.snapshot({ sourceSessionId })
        default:
          throw new Error(`unknown Jingwei tool: ${definition.name}`)
      }
    },
  })
}

export function registerTools(ctx, runtime) {
  if (!ctx?.tools || typeof ctx.tools.register !== 'function') throw new TypeError('DSH tools API is required')
  if (!runtime || !runtime.ready) throw new TypeError('Jingwei runtime is required')
  const disposers = []
  let disposed = false
  const dispose = async () => {
    if (disposed) return
    disposed = true
    for (const unregister of disposers.splice(0).reverse()) {
      try { await unregister?.() } catch {}
    }
  }
  try {
    for (const definition of definitions) {
      const unregister = register(ctx, runtime, definition, () => disposed)
      if (typeof unregister === 'function') disposers.push(unregister)
    }
  } catch (error) {
    void dispose()
    throw error
  }
  return dispose
}
