import { createHash } from 'node:crypto'
import path from 'node:path'
import {
  createPlan,
  readyNodeIds,
  reduceJingweiEvent,
} from './domain.js'
import { dispatchNode, ensureRoleSessions, replayTaskEvents, taskRequestId } from './adapter.js'
import { runCommandGate } from './gates.js'
import { JingweiJournal, resolveJournalFile } from './journal.js'
import { createWorkflowSnapshot, loadSettings, normalizeSettings, resolveSettingsFile, saveSettings } from './settings.js'

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function service(ctx, name) {
  try { return ctx?.get?.(name) } catch { return undefined }
}

function sessionIdFrom(value) {
  return value?.agent?.id
    ?? value?.sessionId
    ?? value?.agent?.session?.id
    ?? value?.session?.id
}

function requestText(value, label, max = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new TypeError(`${label} must be non-empty text`)
  }
  return value.trim()
}

function planningDelegateId(requestId) {
  const digest = createHash('sha256').update(requestId).digest('hex').slice(0, 48)
  return `jingwei-plan-${digest}`
}

function canonicalPath(value) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function activePlan(plan) {
  return ['awaitingApproval', 'active', 'awaitingFinalApproval', 'blocked'].includes(plan.status)
}

function activeNode(node) {
  return ['queued', 'running', 'awaitingGate'].includes(node.status)
}

const EVENT_SUMMARY_TYPES = new Set([
  'planning.requested', 'planning.task.linked', 'planning.submitted',
  'plan.created', 'plan.approval.requested', 'plan.approval.decided', 'plan.final.approval.decided', 'plan.approved', 'plan.status.changed',
  'node.status.changed', 'node.dispatched', 'node.dispatch.intent', 'node.task.linked', 'node.progress', 'node.result', 'node.gate.result',
  'task.event.applied', 'task.event.skipped',
])
const SUMMARY_PLAN_STATUSES = new Set(['draft', 'awaitingApproval', 'active', 'awaitingFinalApproval', 'blocked', 'completed', 'cancelled'])
const SUMMARY_NODE_STATUSES = new Set(['planned', 'waitingDeps', 'ready', 'queued', 'running', 'awaitingGate', 'rework', 'blocked', 'done', 'cancelled'])
const SUMMARY_GATE_STATUSES = new Set(['pending', 'running', 'passed', 'failed', 'awaitingHuman', 'approved', 'rejected', 'skipped'])
const TASK_EVENT_STATUSES = Object.freeze({
  'task.progress': 'running', 'task.completed': 'completed', 'task.failed': 'blocked',
  'task.cancelled': 'blocked', 'task.delivery-unknown': 'blocked', 'task.recovered': 'running',
})

function eventStatus(event) {
  const data = event.data ?? {}
  if (event.type === 'planning.requested') return 'requested'
  if (event.type === 'planning.task.linked') return 'planning'
  if (event.type === 'planning.submitted') return 'submitted'
  if (event.type === 'plan.approval.requested') return 'awaitingApproval'
  if (event.type === 'plan.approved') return 'active'
  if (event.type === 'plan.status.changed') return SUMMARY_PLAN_STATUSES.has(data.status) ? data.status : undefined
  if (event.type === 'node.status.changed') return SUMMARY_NODE_STATUSES.has(data.status) ? data.status : undefined
  if (event.type === 'node.dispatch.intent' || event.type === 'node.task.linked') return 'queued'
  if (event.type === 'node.dispatched' || event.type === 'node.progress') return 'running'
  if (event.type === 'node.result') return 'awaitingGate'
  if (event.type === 'node.gate.result') return SUMMARY_GATE_STATUSES.has(data.status) ? data.status : undefined
  if (event.type === 'task.event.skipped') return 'skipped'
  if (event.type === 'task.event.applied') return TASK_EVENT_STATUSES[data.taskEvent?.type]
  return undefined
}

function safeEventSummary(event, association) {
  if (!EVENT_SUMMARY_TYPES.has(event.type) || !association) return null
  const summary = { seq: event.seq, at: event.at, type: event.type }
  if (association.planId) summary.planId = association.planId
  if (association.nodeId) summary.nodeId = association.nodeId
  if (association.requestId) summary.requestId = association.requestId
  const status = eventStatus(event)
  if (status) summary.status = status
  const decision = event.data?.decision
  if (['plan.approval.decided', 'plan.final.approval.decided'].includes(event.type) && ['approve', 'reject'].includes(decision)) summary.decision = decision
  return summary
}

function eventAssociation(event, owner, plansById, requestsById, requestByTask, nodeByTask) {
  const data = event.data ?? {}
  if (event.type === 'planning.requested') {
    const request = requestsById.get(data.requestId)
    if (request?.ownerSessionId === owner && data.ownerSessionId === owner) return { requestId: request.requestId, ...(request.planId ? { planId: request.planId } : {}) }
    return null
  }
  if (event.type === 'planning.task.linked' || event.type === 'planning.submitted') {
    const request = requestsById.get(data.requestId)
    if (!request) return null
    const planId = data.plan?.id || request.planId
    return { requestId: request.requestId, ...(planId && plansById.has(planId) ? { planId } : {}) }
  }
  if (event.type === 'task.event.applied' || event.type === 'task.event.skipped') {
    const taskId = data.taskEvent?.taskId || data.taskId
    const node = nodeByTask.get(taskId)
    if (node) return { planId: node.plan.id, nodeId: node.node.id, ...(node.plan.requestId ? { requestId: node.plan.requestId } : {}) }
    const request = requestByTask.get(taskId)
    if (request) return { requestId: request.requestId, ...(request.planId ? { planId: request.planId } : {}) }
    return null
  }
  const planId = event.type === 'plan.created' ? data.plan?.id : data.planId
  const plan = plansById.get(planId)
  if (!plan) return null
  const result = { planId: plan.id }
  const nodeId = data.nodeId
  if (nodeId && plan.nodes.some(node => node.id === nodeId)) result.nodeId = nodeId
  if (plan.requestId && requestsById.has(plan.requestId)) result.requestId = plan.requestId
  return result
}

function stateEventAssociation(event, state) {
  const data = event.data ?? {}
  const plansById = new Map(state.plans.map(plan => [plan.id, plan]))
  const requestsById = new Map(state.planningRequests.map(request => [request.requestId, request]))
  const requestForPlan = plan => {
    if (!plan?.requestId) return undefined
    const request = requestsById.get(plan.requestId)
    if (!request || request.planId !== plan.id || request.ownerSessionId !== plan.requestOwnerSessionId) return null
    return request
  }
  const planAssociation = plan => {
    if (!plan?.requestOwnerSessionId) return null
    const request = requestForPlan(plan)
    if (request === null) return null
    return {
      ownerSessionId: plan.requestOwnerSessionId,
      planId: plan.id,
      ...(request ? { requestId: request.requestId } : {}),
    }
  }

  if (event.type === 'planning.requested') {
    const request = requestsById.get(data.requestId)
    if (!request || request.ownerSessionId !== data.ownerSessionId) return null
    const plan = request.planId ? plansById.get(request.planId) : undefined
    if (request.planId && (!plan || plan.requestId !== request.requestId)) return null
    return {
      ownerSessionId: request.ownerSessionId,
      requestId: request.requestId,
      ...(plan ? { planId: plan.id } : {}),
    }
  }
  if (event.type === 'planning.task.linked') {
    const request = requestsById.get(data.requestId)
    if (!request || request.taskId !== data.taskId) return null
    const plan = request.planId ? plansById.get(request.planId) : undefined
    if (request.planId && (!plan || plan.requestId !== request.requestId)) return null
    return {
      ownerSessionId: request.ownerSessionId,
      requestId: request.requestId,
      ...(plan ? { planId: plan.id } : {}),
    }
  }
  if (event.type === 'planning.submitted') {
    const request = requestsById.get(data.requestId)
    const plan = request?.planId ? plansById.get(request.planId) : undefined
    if (!request || !plan || plan.requestId !== request.requestId || plan.requestOwnerSessionId !== request.ownerSessionId) return null
    return { ownerSessionId: request.ownerSessionId, requestId: request.requestId, planId: plan.id }
  }
  if (event.type === 'task.event.applied' || event.type === 'task.event.skipped') {
    const taskId = data.taskEvent?.taskId || data.taskId
    if (typeof taskId !== 'string' || !taskId) return null
    const nodeMatches = []
    for (const plan of state.plans) {
      for (const node of plan.nodes) if (node.collabTaskId === taskId) nodeMatches.push({ plan, node })
    }
    const requestMatches = state.planningRequests.filter(request => request.taskId === taskId)
    if (nodeMatches.length + requestMatches.length !== 1) return null
    if (nodeMatches.length === 1) {
      const { plan, node } = nodeMatches[0]
      const association = planAssociation(plan)
      return association ? { ...association, nodeId: node.id } : null
    }
    const request = requestMatches[0]
    const plan = request.planId ? plansById.get(request.planId) : undefined
    if (request.planId && (!plan || plan.requestId !== request.requestId)) return null
    return {
      ownerSessionId: request.ownerSessionId,
      requestId: request.requestId,
      ...(plan ? { planId: plan.id } : {}),
    }
  }

  const planId = event.type === 'plan.created' ? data.plan?.id : data.planId
  const plan = plansById.get(planId)
  if (!plan) return null
  const association = planAssociation(plan)
  if (!association || (data.nodeId && !plan.nodes.some(node => node.id === data.nodeId))) return null
  return { ...association, ...(data.nodeId ? { nodeId: data.nodeId } : {}) }
}

function executionScope(settings) {
  return {
    repoPath: settings.repoPath,
    workflowPresetId: settings.workflowPresetId,
    router: settings.router,
    roles: settings.roles,
    commandChecks: settings.commandChecks,
    maxAttempts: settings.maxAttempts,
    requirePlanApproval: settings.requirePlanApproval,
    requireFinalApproval: settings.requireFinalApproval,
  }
}

function configurationLockReason(state) {
  const plan = state.plans.find(activePlan)
  if (plan) return `计划「${plan.title}」处于 ${plan.status} 状态`
  const request = state.planningRequests.find(row => !row.planId && ['requested', 'planning', 'awaitingSubmission'].includes(row.status))
  if (request) return `规划请求 ${request.requestId} 尚未提交计划`
  return ''
}

function roleTask(profile, request) {
  const rules = profile.rules.map(rule => `- ${rule}`).join('\n') || '- 无额外规则'
  const skills = profile.skills.map(skill => `- ${skill}`).join('\n') || '- 无额外技能'
  const workflow = request.workflowSnapshot
  const roles = workflow?.roles?.map(role => `- ${role.id}｜${role.name}：${role.responsibility}`).join('\n') ?? '- 使用经纬当前声明的 Worker 配置'
  const phases = workflow?.phases?.map(phase => `- ${phase.id}｜${phase.title}（${phase.roleId}；依赖：${phase.dependsOn.join(', ') || '无'}；交付：${phase.deliverables.join('、')}）`).join('\n') ?? '- 按目标自行规划阶段'
  const task = [
    '# 经纬 Router 规划任务',
    '',
    '## 角色指令',
    profile.systemPrompt,
    '',
    '## 角色规则',
    rules,
    '',
    '## 可用技能',
    skills,
    '',
    '## 冻结工作流契约',
    `工作流：${workflow?.workflowPresetId ?? 'legacy'} v${workflow?.workflowVersion ?? 1}｜${workflow?.label ?? '当前角色配置'}`,
    '只允许使用以下 Worker roleId；计划提交时由 runtime 依据该冻结契约校验。',
    roles,
    '',
    '## 建议阶段',
    '以下阶段是规划指导，应按用户目标裁剪；依赖顺序不得破坏。',
    phases,
    '',
    '## 目标',
    request.goal,
    '',
    `仓库：${request.repoPath}`,
    `请求编号：${request.requestId}`,
    `最终交付审批：${request.requireFinalApproval ? '需要 owner 决策' : '不需要最终审批'}`,
    '请只返回经纬可提交的计划对象，计划必须包含 title、goal、repoPath 和至少一个 DAG 节点。不要修改文件。',
  ].join('\n')
  return {
    task,
    acceptance: '- 返回可通过经纬领域校验的计划对象。\n- 规划过程保持只读，不修改仓库文件。',
  }
}

function cleanSubmittedPlan(input) {
  const value = clone(input)
  const nodes = Array.isArray(value?.nodes) ? value.nodes.map(node => {
    const { result, ...safeNode } = node
    return {
      ...safeNode,
      status: 'planned',
      attempt: 0,
      workerSessionId: '',
      collabTaskId: '',
      dispatchIntent: null,
      progress: [],
      gates: (node.gates ?? []).map(gate => ({ ...gate, status: 'pending', evidence: '' })),
    }
  }) : value?.nodes
  return createPlan({ ...value, status: 'draft', version: 1, nodes })
}

export function createJingweiRuntime(ctx, config = {}, options = {}) {
  return new JingweiRuntime(ctx, config, options)
}

class JingweiRuntime {
  #ctx
  #config
  #sessionCollab
  #runGate
  #settingsFile
  #journal
  #settings
  #state
  #roleReceipts = {}
  #entityEventIndex = { plans: new Map(), requests: new Map() }
  #lastExec
  #timer
  #disposed = false
  #commitTail = Promise.resolve()
  #pollPromise
  #dispatchPromise
  #pendingDelegations = new Set()

  constructor(ctx, config, options) {
    this.#ctx = ctx
    this.#config = config ?? {}
    this.#sessionCollab = options.sessionCollab ?? service(ctx, 'sessionCollab')
    this.#runGate = options.runGate ?? runCommandGate
    this.#settingsFile = resolveSettingsFile(this.#config)
    const journalFile = typeof this.#config.journalFile === 'string'
      ? path.resolve(this.#config.journalFile)
      : resolveJournalFile(this.#config)
    this.#journal = new JingweiJournal(journalFile)
    this.ready = this.#initialize()
  }

  async #initialize() {
    this.#settings = await loadSettings(this.#settingsFile)
    await this.#journal.init()
    this.#entityEventIndex = { plans: new Map(), requests: new Map() }
    this.#state = await this.#journal.replayState({
      onEvent: (event, state) => this.#indexEvent(event, state),
    })
    if (this.#settings.repoPath) await this.#ensureRoles()
    if (this.#disposed) return this

    await this.#resumePlanningRequests()
    if (this.#hasUnlinkedIntent()) await this.#dispatchWithLock().catch(() => {})
    this.#startPolling()
    return this
  }

  #startPolling() {
    if (this.#timer) clearInterval(this.#timer)
    if (this.#disposed || !this.#settings) return
    this.#timer = setInterval(() => { this.poll().catch(() => {}) }, this.#settings.pollIntervalMs)
    this.#timer.unref?.()
  }

  async #ensureRoles() {
    if (!this.#settings?.repoPath) throw new Error('configure an absolute repository path before starting roles')
    this.#roleReceipts = await ensureRoleSessions(this.#sessionCollab, this.#settings)
    return this.#roleReceipts
  }

  #trackDelegation(promise) {
    const tracked = Promise.resolve(promise)
    this.#pendingDelegations.add(tracked)
    tracked.finally(() => this.#pendingDelegations.delete(tracked)).catch(() => {})
    return tracked
  }

  #indexEvent(event, state) {
    const association = stateEventAssociation(event, state)
    if (!association?.ownerSessionId) return
    const summary = safeEventSummary(event, association)
    if (!summary) return
    if (association.planId) this.#entityEventIndex.plans.set(association.planId, summary)
    if (association.requestId) this.#entityEventIndex.requests.set(association.requestId, summary)
  }

  #lastEvent(kind, id) {
    const summary = this.#entityEventIndex[kind].get(id)
    return summary ? clone(summary) : undefined
  }

  #commit(type, data) {
    const operation = async () => {
      const preview = {
        seq: this.#journal.latestSeq + 1,
        type,
        at: new Date().toISOString(),
        data,
      }
      reduceJingweiEvent(this.#state, preview)
      const event = await this.#journal.append(type, data)
      this.#state = reduceJingweiEvent(this.#state, event)
      this.#indexEvent(event, this.#state)
      return event
    }
    const current = this.#commitTail.then(operation, operation)
    this.#commitTail = current.then(() => undefined, () => undefined)
    return current
  }

  #request(requestId) {
    return this.#state.planningRequests.find(row => row.requestId === requestId)
  }

  #plan(planId) {
    const plan = this.#state.plans.find(row => row.id === planId)
    if (!plan) throw new TypeError(`unknown plan ${planId}`)
    return plan
  }

  #node(plan, nodeId) {
    const node = plan.nodes.find(row => row.id === nodeId)
    if (!node) throw new TypeError(`unknown node ${nodeId}`)
    return node
  }

  #assertHumanOwner(plan, actor) {
    const actorSessionId = requestText(actor?.sessionId, 'actor.sessionId')
    if (actor?.kind !== 'human') throw new Error('a verified human actor is required')
    if (Object.values(this.#roleReceipts).some(receipt => receipt.sessionId === actorSessionId)) {
      throw new Error('role sessions cannot act as human approvers')
    }
    if (plan.requestOwnerSessionId && plan.requestOwnerSessionId !== actorSessionId) {
      throw new Error('only the plan owner may approve or recover this plan')
    }
    return actorSessionId
  }

  async #resolveAgent(id) {
    let agent
    try { agent = await service(this.#ctx, 'agents')?.get?.(id) } catch {}
    if (!agent) {
      try { agent = await service(this.#ctx, 'sessionController')?.resolveAgent?.(id) } catch {}
    }
    return agent?.id === id ? agent : undefined
  }

  async #roleExec(roleId, fallback = this.#lastExec) {
    const receipt = this.#roleReceipts[roleId]
    if (!receipt?.sessionId) throw new Error(`role ${roleId} has not been initialized`)
    if (sessionIdFrom(fallback) === receipt.sessionId) return fallback
    const agent = await this.#resolveAgent(receipt.sessionId)
    if (!agent) throw new Error(`could not resolve the ${roleId} role session`)
    const exec = Object.create(fallback && typeof fallback === 'object' ? fallback : null)
    Object.defineProperties(exec, {
      agent: { value: agent, enumerable: true },
      session: { value: agent.session, enumerable: true },
      sessionId: { value: receipt.sessionId, enumerable: true },
    })
    return exec
  }

  #assertMainSession(exec) {
    const id = requestText(sessionIdFrom(exec), 'exec agent session id')
    if (Object.values(this.#roleReceipts).some(receipt => receipt.sessionId === id)) {
      throw new Error('role sessions cannot submit owner requests')
    }
    const session = exec?.agent?.session ?? exec?.session
    const header = session?.header
    if (session?.origin === 'subagent' || header?.origin === 'subagent'
      || session?.parentSessionId || header?.parentSessionId
      || Number(header?.delegationDepth) > 0) {
      throw new Error('planning requests require a main session')
    }
    return id
  }

  async #delegatePlanning(request, exec = this.#lastExec) {
    const existing = this.#request(request.requestId)
    if (!existing) throw new TypeError(`unknown planning request ${request.requestId}`)
    if (existing.taskId) return existing.taskId
    const receipts = await this.#ensureRoles()
    const router = receipts.router
    const profile = this.#settings.router
    const composed = roleTask(profile, existing)
    const operation = (async () => {
      const result = await this.#sessionCollab.tools.delegate({
        targetSessionId: router.sessionId,
        repoPath: existing.repoPath,
        task: composed.task,
        acceptance: composed.acceptance,
        requestId: planningDelegateId(existing.requestId),
        accessMode: 'read',
        writeScopes: [],
      }, exec)
      const taskId = requestText(result?.taskId, 'planning taskId')
      const current = this.#request(existing.requestId)
      if (!current.taskId) await this.#commit('planning.task.linked', { requestId: existing.requestId, taskId })
      return taskId
    })()
    return this.#trackDelegation(operation)
  }

  async #resumePlanningRequests() {
    const pending = this.#state.planningRequests.filter(row => !row.taskId && row.status === 'requested')
    for (const request of pending) {
      try { await this.#delegatePlanning(request) } catch {}
    }
  }

  #hasUnlinkedIntent() {
    return this.#state.plans.some(plan => plan.nodes.some(node =>
      node.status === 'queued' && !node.collabTaskId && node.dispatchIntent?.requestId,
    ))
  }

  #isLinkedTask(taskId) {
    let matches = 0
    for (const request of this.#state.planningRequests) if (request.taskId === taskId) matches++
    for (const plan of this.#state.plans) {
      for (const node of plan.nodes) if (node.collabTaskId === taskId) matches++
    }
    return matches === 1
  }

  async #taskResult(taskId) {
    if (typeof this.#sessionCollab?.getTask !== 'function') throw new Error('sessionCollab.getTask is unavailable')
    const task = await this.#sessionCollab.getTask(taskId)
    if (!task) throw new Error(`task ${taskId} is unavailable`)
    if (task.status && task.status !== 'completed') throw new Error(`task ${taskId} is not completed`)
    return clone(task.result ?? task)
  }

  async #applyTaskEvents() {
    const pending = [...this.#pendingDelegations]
    if (pending.length) await Promise.allSettled(pending)
    let hasMore = true
    while (hasMore) {
      const page = await replayTaskEvents(this.#sessionCollab, this.#state.taskEventCursor, 100)
      const events = page?.events
      if (!Array.isArray(events)) throw new TypeError('sessionCollab returned invalid task event replay data')
      if (!events.length) {
        if (Number.isSafeInteger(page.latestSeq) && page.latestSeq > this.#state.taskEventCursor) {
          throw new Error('task event replay omitted events before its global cursor')
        }
        break
      }
      for (const taskEvent of events) {
        const sourceSeq = taskEvent?.seq
        if (!Number.isSafeInteger(sourceSeq) || sourceSeq <= 0) throw new TypeError('task event seq must be positive')
        if (sourceSeq <= this.#state.taskEventCursor) continue
        if (sourceSeq !== this.#state.taskEventCursor + 1) throw new Error('task event source cursor is not contiguous')
        const taskId = requestText(taskEvent.taskId, 'taskEvent.taskId')
        if (!this.#isLinkedTask(taskId)) {
          await this.#commit('task.event.skipped', {
            sourceSeq,
            taskId,
            reason: 'task is not linked to a Jingwei request or node',
          })
          continue
        }
        const data = { sourceSeq, taskEvent }
        if (taskEvent.type === 'task.completed') data.taskResult = await this.#taskResult(taskId)
        await this.#commit('task.event.applied', data)
      }
      hasMore = page.hasMore === true
    }
  }

  async #dispatchOne(plan, node, exec) {
    const settings = this.#settings
    const receipts = this.#roleReceipts
    let intent = node.dispatchIntent
    if (!(node.status === 'queued' && !node.collabTaskId && intent)) {
      if (!['ready', 'rework'].includes(node.status)) return null
      const workerSessionId = node.workerSessionId || receipts[node.roleId]?.sessionId
      if (!workerSessionId) throw new Error(`Worker role ${node.roleId} has not been initialized`)
      const attempt = node.attempt + 1
      const requestId = taskRequestId(plan.id, node.id, attempt)
      await this.#commit('node.dispatch.intent', {
        planId: plan.id,
        nodeId: node.id,
        attempt,
        requestId,
        workerSessionId,
      })
      plan = this.#plan(plan.id)
      node = this.#node(plan, node.id)
      intent = node.dispatchIntent
    }
    const workerReceipt = receipts[node.roleId]
    if (!workerReceipt) throw new Error(`Worker role ${node.roleId} has not been initialized`)
    const effectiveReceipts = {
      ...receipts,
      [node.roleId]: { ...workerReceipt, sessionId: intent.workerSessionId },
    }
    const routerExec = await this.#roleExec('router', exec)
    const operation = (async () => {
      const result = await dispatchNode(
        this.#sessionCollab,
        routerExec,
        settings,
        plan,
        node,
        effectiveReceipts,
        { requestId: intent.requestId },
      )
      const taskId = requestText(result?.taskId, 'Worker taskId')
      const current = this.#node(this.#plan(plan.id), node.id)
      if (!current.collabTaskId) {
        await this.#commit('node.task.linked', {
          planId: plan.id,
          nodeId: node.id,
          attempt: intent.attempt,
          requestId: intent.requestId,
          taskId,
        })
      }
      return taskId
    })()
    return this.#trackDelegation(operation)
  }

  #nextReadyNode() {
    for (const plan of this.#state.plans) {
      const nodeId = readyNodeIds(plan)[0]
      if (nodeId) return { plan, node: this.#node(plan, nodeId) }
    }
    return null
  }

  async #dispatchReady(exec = this.#lastExec) {
    if (!this.#settings.repoPath) return clone(this.#state)
    if (!Object.keys(this.#roleReceipts).length) await this.#ensureRoles()
    const active = this.#state.plans.flatMap(plan => plan.nodes
      .filter(activeNode)
      .map(node => ({ plan, node })))
    if (active.length > 1) throw new Error('multiple Jingwei nodes are already active')
    if (active.length) {
      const pending = active.find(({ node }) => node.status === 'queued' && !node.collabTaskId && node.dispatchIntent?.requestId)
      if (pending) await this.#dispatchOne(pending.plan, pending.node, exec)
      return clone(this.#state)
    }
    const next = this.#nextReadyNode()
    if (!next) return clone(this.#state)
    await this.#dispatchOne(next.plan, next.node, exec)
    return clone(this.#state)
  }

  async #runPendingGates() {
    const pendingNodes = this.#state.plans.flatMap(plan => plan.nodes
      .filter(node => node.status === 'awaitingGate')
      .map(node => ({ plan, node })))
    for (const { plan: initialPlan, node: initialNode } of pendingNodes) {
      let plan = this.#plan(initialPlan.id)
      let node = this.#node(plan, initialNode.id)
      for (const gate of node.gates) {
        if (node.status !== 'awaitingGate' || gate.status !== 'pending' || gate.type !== 'command') continue
        let result
        try {
          result = await this.#runGate(this.#settings, gate, plan.repoPath)
        } catch (error) {
          result = { status: 'failed', summary: error?.message ?? String(error) }
        }
        const status = result?.status === 'passed' ? 'passed' : 'failed'
        const evidence = [result?.summary, result?.output]
          .filter(value => typeof value === 'string' && value)
          .join('\n')
          .slice(0, 4000)
        await this.#commit('node.gate.result', {
          planId: plan.id,
          nodeId: node.id,
          gateId: gate.id,
          status,
          evidence,
          retryAllowed: node.attempt < this.#settings.maxAttempts,
        })
        plan = this.#plan(plan.id)
        node = this.#node(plan, node.id)
      }
    }
  }

  async requestPlan({ requestId, goal }, exec) {
    await this.ready
    this.#lastExec = exec ?? this.#lastExec
    const ownerSessionId = this.#assertMainSession(exec)
    const normalizedRequestId = requestText(requestId, 'requestId', 160)
    const normalizedGoal = requestText(goal, 'goal', 8000)
    if (!this.#settings.repoPath) throw new Error('configure an absolute repository path before planning')
    const workflowSnapshot = createWorkflowSnapshot(this.#settings)
    const routerSessionId = (await this.#ensureRoles()).router.sessionId
    let request = this.#request(normalizedRequestId)
    if (request) {
      if (request.ownerSessionId !== ownerSessionId || request.goal !== normalizedGoal
        || canonicalPath(request.repoPath) !== canonicalPath(this.#settings.repoPath)
        || JSON.stringify(request.workflowSnapshot) !== JSON.stringify(workflowSnapshot)
         || Boolean(request.requireFinalApproval) !== Boolean(this.#settings.requireFinalApproval)) {
        throw new Error('planning request owner or content conflict')
      }
    } else {
      await this.#commit('planning.requested', {
        requestId: normalizedRequestId,
        ownerSessionId,
        repoPath: this.#settings.repoPath,
        goal: normalizedGoal,
        routerSessionId,
        requireFinalApproval: this.#settings.requireFinalApproval,
        workflowSnapshot,
      })
      request = this.#request(normalizedRequestId)
    }
    const taskId = await this.#delegatePlanning(request, exec)
    return { requestId: normalizedRequestId, taskId, routerSessionId }
  }

  async submitPlan({ requestId, plan }, exec) {
    await this.ready
    const normalizedRequestId = requestText(requestId, 'requestId', 160)
    const request = this.#request(normalizedRequestId)
    if (!request) throw new TypeError(`unknown planning request ${normalizedRequestId}`)
    const submitter = requestText(sessionIdFrom(exec), 'Router session id')
    if (submitter !== request.routerSessionId) throw new Error('only the assigned Router session may submit this plan')
    const validatedPlan = cleanSubmittedPlan(plan)
    if (canonicalPath(validatedPlan?.repoPath ?? '') !== canonicalPath(request.repoPath)) {
      throw new Error('planning submission repository conflict')
    }
    await this.#commit('planning.submitted', {
      requestId: normalizedRequestId,
      ownerSessionId: request.ownerSessionId,
      plan: validatedPlan,
    })
    const submitted = this.#request(normalizedRequestId)
    const created = this.#plan(submitted.planId)
    if (this.#settings.requirePlanApproval) {
      if (created.status === 'draft') await this.#commit('plan.approval.requested', { planId: created.id })
    } else if (created.status === 'draft') {
      await this.#commit('plan.approval.requested', { planId: created.id })
      await this.#commit('plan.approved', { planId: created.id })
      this.#lastExec = exec
      await this.dispatchReady()
    }
    return this.getSnapshot({ sourceSessionId: request.ownerSessionId })
  }

  async decidePlan(payload, actor) {
    await this.ready
    const plan = this.#plan(requestText(payload?.planId, 'planId'))
    const actorSessionId = this.#assertHumanOwner(plan, actor)
    const decision = requestText(payload?.decision, 'decision', 16)
    if (!['approve', 'reject'].includes(decision)) throw new TypeError('decision must be approve or reject')
    const decisionId = requestText(payload?.decisionId, 'decisionId', 160)
    const reason = payload.reason === undefined ? '' : requestText(payload.reason, 'reason', 2000)
    const requestedPhase = payload.phase === undefined ? 'initial' : requestText(payload.phase, 'phase', 16)
    if (!['initial', 'final'].includes(requestedPhase)) throw new TypeError('phase must be initial or final')
    const finalStage = requestedPhase === 'final'
    const otherStageDecisions = finalStage ? this.#state.approvalDecisions : this.#state.finalApprovalDecisions
    if (otherStageDecisions.some(row => row.decisionId === decisionId)) {
      throw new Error('plan decisionId conflicts across approval stages')
    }
    const priorDecisions = (finalStage ? this.#state.finalApprovalDecisions : this.#state.approvalDecisions)
      .filter(row => row.planId === plan.id)
    if (priorDecisions.length) {
      const prior = priorDecisions.at(-1)
      if (prior.decision !== decision || prior.actorSessionId !== actorSessionId || prior.reason !== reason) {
        throw new Error('plan decision conflicts with the recorded owner decision')
      }
      return this.getSnapshot({ sourceSessionId: actorSessionId })
    }
    const eventType = finalStage ? 'plan.final.approval.decided' : 'plan.approval.decided'
    await this.#commit(eventType, {
      planId: plan.id,
      decision,
      actorSessionId,
      decisionId,
      ...(reason ? { reason } : {}),
    })
    if (decision === 'approve' && !finalStage) await this.dispatchReady()
    return this.getSnapshot({ sourceSessionId: actorSessionId })
  }

  async decideGate(payload, actor) {
    await this.ready
    const plan = this.#plan(requestText(payload?.planId, 'planId'))
    const actorSessionId = this.#assertHumanOwner(plan, actor)
    const node = this.#node(plan, requestText(payload?.nodeId, 'nodeId'))
    if (node.status !== 'awaitingGate') throw new Error('node is not awaiting a gate decision')
    const gateId = requestText(payload?.gateId, 'gateId')
    const gate = node.gates.find(row => row.id === gateId)
    if (!gate) throw new TypeError(`unknown gate ${gateId}`)
    if (gate.type === 'command') throw new Error('command gates must run through the configured gate runner')
    const decision = requestText(payload?.decision, 'decision', 64)
    const status = ['approve', 'approved'].includes(decision) ? 'approved'
      : ['reject', 'rejected'].includes(decision) ? 'rejected'
        : null
    if (!status) throw new TypeError('gate decision must be approve or reject')
    const evidence = payload.reason === undefined ? '' : requestText(payload.reason, 'reason', 2000)
    await this.#commit('node.gate.result', {
      planId: plan.id, nodeId: node.id, gateId, status, evidence,
      retryAllowed: node.attempt < this.#settings.maxAttempts,
    })
    await this.dispatchReady()
    return this.getSnapshot({ sourceSessionId: actorSessionId })
  }

  async recoverNode(payload, actor) {
    await this.ready
    const plan = this.#plan(requestText(payload?.planId, 'planId'))
    const actorSessionId = this.#assertHumanOwner(plan, actor)
    const node = this.#node(plan, requestText(payload?.nodeId, 'nodeId'))
    if (node.status !== 'blocked') throw new Error('only a blocked node can be recovered')
    if (payload?.confirmedSafe !== true) throw new Error('manual recovery requires confirmedSafe=true')
    const action = requestText(payload?.action, 'action', 16)
    if (!['retry', 'abandon'].includes(action)) throw new TypeError('recovery action must be retry or abandon')
    if (action === 'retry') {
      await this.#commit('node.status.changed', { planId: plan.id, nodeId: node.id, status: 'ready' })
      await this.dispatchReady()
    } else {
      await this.#commit('node.status.changed', { planId: plan.id, nodeId: node.id, status: 'cancelled' })
      const current = this.#plan(plan.id)
      if (current.status === 'active') await this.#commit('plan.status.changed', { planId: plan.id, status: 'cancelled' })
    }
    return this.getSnapshot({ sourceSessionId: actorSessionId })
  }

  async #dispatchWithLock(exec = this.#lastExec) {
    if (this.#dispatchPromise) return this.#dispatchPromise
    const operation = this.#dispatchReady(exec)
    this.#dispatchPromise = operation.finally(() => { this.#dispatchPromise = undefined })
    return this.#dispatchPromise
  }

  async dispatchReady() {
    await this.ready
    return this.#dispatchWithLock()
  }

  async poll() {
    await this.ready
    if (this.#pollPromise) return this.#pollPromise
    const operation = (async () => {
      await this.#applyTaskEvents()
      await this.#runPendingGates()
      await this.#dispatchWithLock()
      return clone(this.#state)
    })()
    this.#pollPromise = operation.finally(() => { this.#pollPromise = undefined })
    return this.#pollPromise
  }

  async snapshot(options = {}) {
    return this.getSnapshot(options)
  }

  async getSnapshot({ sourceSessionId } = {}) {
    await this.ready
    const configurationLock = configurationLockReason(this.#state)
    if (sourceSessionId === undefined) return {
      ...clone(this.#state),
      configurationLocked: Boolean(configurationLock),
      configurationLockReason: configurationLock,
    }
    const owner = requestText(sourceSessionId, 'sourceSessionId')
    const plans = this.#state.plans.filter(plan => plan.requestOwnerSessionId === owner)
    const planIds = new Set(plans.map(plan => plan.id))
    const requests = this.#state.planningRequests.filter(request => request.ownerSessionId === owner)
    const sessionIds = new Set(requests.map(request => request.routerSessionId))
    for (const plan of plans) {
      sessionIds.add(plan.routerSessionId)
      for (const node of plan.nodes) sessionIds.add(node.workerSessionId)
    }
    return {
      lastSeq: this.#state.lastSeq,
      taskEventCursor: this.#state.taskEventCursor,
      roleSessions: clone(Object.values(this.#roleReceipts).filter(row => sessionIds.has(row.sessionId))),
      plans: plans.map(plan => {
        const lastEvent = this.#lastEvent('plans', plan.id)
        return { ...clone(plan), ...(lastEvent ? { lastEvent } : {}) }
      }),
      planningRequests: requests.map(request => {
        const lastEvent = !request.planId ? this.#lastEvent('requests', request.requestId) : undefined
        return { ...clone(request), ...(lastEvent ? { lastEvent } : {}) }
      }),
      approvalDecisions: clone(this.#state.approvalDecisions.filter(decision => planIds.has(decision.planId))),
      finalApprovalDecisions: clone(this.#state.finalApprovalDecisions.filter(decision => planIds.has(decision.planId))),
      configurationLocked: Boolean(configurationLock),
      configurationLockReason: configurationLock ? '存在未完成的规划或计划' : '',
    }
  }

  async eventSummary({ sourceSessionId, planId, after = 0, limit = 50 } = {}) {
    await this.ready
    const owner = requestText(sourceSessionId, 'sourceSessionId')
    if (planId !== undefined) requestText(planId, 'planId')
    if (!Number.isSafeInteger(after) || after < 0) throw new TypeError('after must be a non-negative safe integer')
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('limit must be from 1 to 100')
    await this.#commitTail

    const highWater = this.#state.lastSeq
    if (after > highWater) throw new RangeError('after must not exceed the latest journal sequence')
    const ownerPlans = this.#state.plans.filter(plan => plan.requestOwnerSessionId === owner)
    const targetPlans = planId === undefined ? ownerPlans : ownerPlans.filter(plan => plan.id === planId)
    const plansById = new Map(targetPlans.map(plan => [plan.id, plan]))
    const planRequestIds = new Set(targetPlans.map(plan => plan.requestId).filter(Boolean))
    const requests = this.#state.planningRequests.filter(request => request.ownerSessionId === owner
      && (planId === undefined || request.planId === planId || planRequestIds.has(request.requestId)))
    const requestsById = new Map(requests.map(request => [request.requestId, request]))
    const taskRefCounts = new Map()
    const countTaskRef = taskId => {
      if (taskId) taskRefCounts.set(taskId, (taskRefCounts.get(taskId) ?? 0) + 1)
    }
    for (const request of this.#state.planningRequests) countTaskRef(request.taskId)
    for (const plan of this.#state.plans) {
      for (const node of plan.nodes) countTaskRef(node.collabTaskId)
    }
    const requestByTask = new Map(requests.filter(request => request.taskId && taskRefCounts.get(request.taskId) === 1)
      .map(request => [request.taskId, request]))
    const nodeByTask = new Map()
    for (const plan of targetPlans) {
      for (const node of plan.nodes) {
        if (node.collabTaskId && taskRefCounts.get(node.collabTaskId) === 1) nodeByTask.set(node.collabTaskId, { plan, node })
      }
    }

    const summaries = []
    let cursor = after
    let scanned = 0
    const scanLimit = 1000
    while (cursor < highWater && summaries.length < limit && scanned < scanLimit) {
      const page = await this.#journal.readAfter(cursor, Math.min(100, highWater - cursor))
      if (!page.events.length) {
        cursor = Math.min(page.nextCursor, highWater)
        break
      }
      let pageStopped = false
      for (const event of page.events) {
        if (event.seq > highWater) break
        cursor = event.seq
        scanned++
        const association = eventAssociation(event, owner, plansById, requestsById, requestByTask, nodeByTask)
        const summary = safeEventSummary(event, association)
        if (summary) summaries.push(summary)
        if (summaries.length >= limit || scanned >= scanLimit) {
          pageStopped = true
          break
        }
      }
      if (pageStopped) break
      if (!page.hasMore && cursor < highWater) cursor = highWater
    }
    return { events: summaries, after, nextCursor: cursor, latestSeq: highWater, hasMore: cursor < highWater }
  }

  async settingsLock() {
    await this.ready
    await this.#commitTail
    const locked = Boolean(configurationLockReason(this.#state))
    return { locked, reasonCode: locked ? 'active-work' : 'unlocked', settingsRevision: this.#settings.revision }
  }

  async getSettings() {
    await this.ready
    return clone(this.#settings)
  }

  async updateSettings(settingsInput) {
    await this.ready
    const settings = normalizeSettings({ ...settingsInput, revision: this.#settings.revision + 1 })
    const locked = Boolean(configurationLockReason(this.#state))
    if (locked && JSON.stringify(executionScope(settings)) !== JSON.stringify(executionScope(this.#settings))) {
      throw new Error('settings cannot change while a plan is active or a planning request is pending')
    }
    const saved = await saveSettings(this.#settingsFile, settings)
    this.#settings = saved
    this.#roleReceipts = {}
    if (this.#settings.repoPath) await this.#ensureRoles()
    this.#startPolling()
    return clone(this.#settings)
  }

  async dispose() {
    this.#disposed = true
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = undefined
    await this.ready.catch(() => {})
    await this.#pollPromise?.catch(() => {})
  }
}
