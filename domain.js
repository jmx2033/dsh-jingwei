import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { normalizeWorkflowSnapshot } from './settings.js'
import { allWorkerRoleIds } from './role-presets/index.js'

export const PLAN_STATUSES = Object.freeze(['draft', 'awaitingApproval', 'active', 'awaitingFinalApproval', 'blocked', 'completed', 'cancelled'])
export const NODE_STATUSES = Object.freeze([
  'planned', 'waitingDeps', 'ready', 'queued', 'running', 'awaitingGate', 'rework', 'blocked', 'done', 'cancelled',
])
export const GATE_TYPES = Object.freeze(['command', 'review', 'human'])
export const GATE_STATUSES = Object.freeze(['pending', 'running', 'passed', 'failed', 'awaitingHuman', 'approved', 'rejected', 'skipped'])
export const ARTIFACT_KINDS = Object.freeze(['diff', 'commit', 'report', 'contract', 'check-run', 'file', 'note', 'other'])
export const JINGWEI_EVENT_TYPES = Object.freeze([
  'plan.created', 'plan.approval.requested', 'plan.approval.decided', 'plan.final.approval.decided', 'plan.approved', 'plan.status.changed',
  'planning.requested', 'planning.task.linked', 'planning.submitted',
  'node.status.changed', 'node.dispatched', 'node.dispatch.intent', 'node.task.linked', 'node.progress', 'node.result', 'node.gate.result',
  'task.event.applied', 'task.event.skipped',
])

const PLAN_TRANSITIONS = {
  draft: ['awaitingApproval', 'cancelled'],
  awaitingApproval: ['active', 'cancelled'],
  active: ['blocked', 'awaitingFinalApproval', 'completed', 'cancelled'],
  awaitingFinalApproval: ['completed', 'cancelled'],
  blocked: ['active', 'cancelled'],
  completed: [],
  cancelled: [],
}
const NODE_TRANSITIONS = {
  planned: ['waitingDeps', 'ready', 'blocked', 'cancelled'],
  waitingDeps: ['ready', 'blocked', 'cancelled'],
  ready: ['queued', 'blocked', 'cancelled'],
  queued: ['running', 'blocked', 'cancelled'],
  running: ['awaitingGate', 'blocked', 'cancelled'],
  awaitingGate: ['done', 'rework', 'blocked', 'cancelled'],
  rework: ['queued', 'blocked', 'cancelled'],
  blocked: ['ready', 'queued', 'cancelled'],
  done: [],
  cancelled: [],
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function plainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain object`)
  }
  return value
}

function text(value, label, max, { required = true } = {}) {
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) throw new TypeError(`${label} must be text`)
  const result = value.trim()
  if (required && !result) throw new TypeError(`${label} must not be empty`)
  return result
}

function stringArray(value, label, { min = 0, max = 100, itemMax = 2000 } = {}) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new TypeError(`${label} has an invalid item count`)
  return value.map((item, index) => text(item, `${label}[${index}]`, itemMax))
}

function id(value, label = 'id') {
  const result = text(value, label, 128)
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(result)) throw new TypeError(`${label} is invalid`)
  return result
}

function optionalText(value, label, max = 2000) {
  return value === undefined || value === null ? '' : text(value, label, max, { required: false })
}

function normalizeArtifact(value, label, fallbackId) {
  const artifact = plainObject(value, label)
  const allowed = new Set(['id', 'kind', 'title', 'path', 'url', 'commit', 'sha256', 'description', 'producerNodeId', 'metadata'])
  for (const key of Object.keys(artifact)) if (!allowed.has(key)) throw new TypeError(`unknown ${label} field: ${key}`)
  const kind = text(artifact.kind, `${label}.kind`, 64)
  const result = { id: id(artifact.id ?? fallbackId, `${label}.id`), kind }
  for (const key of ['title', 'path', 'url', 'commit', 'sha256', 'description', 'producerNodeId']) {
    if (artifact[key] !== undefined) result[key] = text(artifact[key], `${label}.${key}`, 2000, { required: false })
  }
  if (artifact.metadata !== undefined) {
    const metadata = plainObject(artifact.metadata, `${label}.metadata`)
    const serialized = JSON.stringify(metadata)
    if (serialized.length > 4000) throw new RangeError(`${label}.metadata exceeds 4000 serialized characters`)
    result.metadata = clone(metadata)
  }
  return result
}

function normalizeGate(value, index, nodeId) {
  const gate = plainObject(value, `node ${nodeId}.gates[${index}]`)
  const allowed = new Set(['id', 'name', 'type', 'required', 'config', 'status', 'evidence'])
  for (const key of Object.keys(gate)) if (!allowed.has(key)) throw new TypeError(`unknown gate field: ${key}`)
  const gateId = id(gate.id, `node ${nodeId}.gates[${index}].id`)
  const name = text(gate.name ?? gateId, `gate ${gateId}.name`, 200)
  const type = text(gate.type, `gate ${gateId}.type`, 32)
  if (!GATE_TYPES.includes(type)) throw new TypeError(`gate ${gateId}.type is invalid`)
  const required = gate.required ?? true
  if (typeof required !== 'boolean') throw new TypeError(`gate ${gateId}.required must be boolean`)
  const status = gate.status ?? 'pending'
  if (!GATE_STATUSES.includes(status)) throw new TypeError(`gate ${gateId}.status is invalid`)
  const config = gate.config === undefined ? {} : plainObject(gate.config, `gate ${gateId}.config`)
  if (JSON.stringify(config).length > 4000) throw new RangeError(`gate ${gateId}.config is too large`)
  return { id: gateId, name, type, required, config: clone(config), status, evidence: optionalText(gate.evidence, `gate ${gateId}.evidence`, 4000) }
}

function normalizeCheck(value, label) {
  const check = plainObject(value, label)
  const allowed = new Set(['name', 'status', 'command', 'exitCode', 'durationMs', 'summary', 'output'])
  for (const key of Object.keys(check)) if (!allowed.has(key)) throw new TypeError(`unknown ${label} field: ${key}`)
  const status = check.status ?? 'unknown'
  if (!['passed', 'failed', 'skipped', 'unknown'].includes(status)) throw new TypeError(`${label}.status is invalid`)
  const result = { name: text(check.name, `${label}.name`, 200), status }
  for (const key of ['command', 'summary', 'output']) {
    if (check[key] !== undefined && check[key] !== null) {
      const max = key === 'output' ? 4000 : key === 'command' ? 2000 : 2000
      const valueText = text(check[key], `${label}.${key}`, max, { required: false })
      if (valueText) result[key] = valueText
    }
  }
  if (check.exitCode !== undefined) {
    if (!Number.isSafeInteger(check.exitCode)) throw new TypeError(`${label}.exitCode must be a safe integer`)
    result.exitCode = check.exitCode
  }
  if (check.durationMs !== undefined) {
    if (!Number.isSafeInteger(check.durationMs) || check.durationMs < 0) throw new TypeError(`${label}.durationMs must be a non-negative safe integer`)
    result.durationMs = check.durationMs
  }
  return result
}

function normalizeResult(value, nodeId) {
  const result = plainObject(value, `node ${nodeId}.result`)
  const allowed = new Set(['summary', 'changedFiles', 'openIssues', 'artifacts', 'checks', 'lateResult'])
  for (const key of Object.keys(result)) if (!allowed.has(key)) throw new TypeError(`unknown node result field: ${key}`)
  const changedFiles = stringArray(result.changedFiles ?? [], `node ${nodeId}.result.changedFiles`, { max: 100, itemMax: 1000 })
  const openIssues = stringArray(result.openIssues ?? [], `node ${nodeId}.result.openIssues`, { max: 50, itemMax: 2000 })
  const artifacts = (result.artifacts ?? []).map((item, index) => normalizeArtifact(
    item, `node ${nodeId}.result.artifacts[${index}]`, `${nodeId}-artifact-${index + 1}`,
  ))
  if (artifacts.length > 50) throw new TypeError(`node ${nodeId}.result has too many artifacts`)
  const checks = result.checks ?? []
  if (!Array.isArray(checks) || checks.length > 50) throw new TypeError(`node ${nodeId}.result.checks is invalid`)
  return {
    summary: text(result.summary ?? '', `node ${nodeId}.result.summary`, 8000, { required: false }),
    changedFiles, openIssues, artifacts,
    checks: checks.map((item, index) => normalizeCheck(item, `node ${nodeId}.result.checks[${index}]`)),
    ...(result.lateResult === true ? { lateResult: true } : {}),
  }
}

function normalizeDispatchIntent(value, nodeId) {
  if (value === undefined || value === null) return null
  const intent = plainObject(value, `node ${nodeId}.dispatchIntent`)
  const allowed = new Set(['attempt', 'requestId', 'workerSessionId', 'at'])
  for (const key of Object.keys(intent)) if (!allowed.has(key)) throw new TypeError(`unknown node ${nodeId}.dispatchIntent field: ${key}`)
  if (!Number.isSafeInteger(intent.attempt) || intent.attempt < 1) throw new TypeError(`node ${nodeId}.dispatchIntent.attempt is invalid`)
  return {
    attempt: intent.attempt,
    requestId: optionalText(intent.requestId, `node ${nodeId}.dispatchIntent.requestId`, 256),
    workerSessionId: text(intent.workerSessionId, `node ${nodeId}.dispatchIntent.workerSessionId`, 256),
    at: text(intent.at, `node ${nodeId}.dispatchIntent.at`, 64),
  }
}

function normalizeNode(value, index, allowedRoleIds = allWorkerRoleIds()) {
  const node = plainObject(value, `nodes[${index}]`)
  const allowed = new Set([
    'id', 'title', 'description', 'roleId', 'dependsOn', 'inputArtifacts', 'outputContract',
    'acceptance', 'gates', 'status', 'attempt', 'workerSessionId', 'collabTaskId', 'dispatchIntent', 'result', 'progress',
  ])
  for (const key of Object.keys(node)) if (!allowed.has(key)) throw new TypeError(`unknown node field: ${key}`)
  const nodeId = id(node.id, `nodes[${index}].id`)
  const roleId = text(node.roleId, `node ${nodeId}.roleId`, 128)
  if (!allowedRoleIds.includes(roleId)) throw new TypeError(`node ${nodeId} references unknown Worker role ${roleId}`)
  const status = node.status ?? 'planned'
  if (!NODE_STATUSES.includes(status)) throw new TypeError(`node ${nodeId}.status is invalid`)
  const attempt = node.attempt ?? 0
  if (!Number.isSafeInteger(attempt) || attempt < 0) throw new TypeError(`node ${nodeId}.attempt is invalid`)
  const gates = (node.gates ?? []).map((gate, gateIndex) => normalizeGate(gate, gateIndex, nodeId))
  if (new Set(gates.map(gate => gate.id)).size !== gates.length) throw new TypeError(`node ${nodeId} has duplicate gate ids`)
  const progress = (node.progress ?? []).map((item, progressIndex) => {
    const row = plainObject(item, `node ${nodeId}.progress[${progressIndex}]`)
    return { at: text(row.at, 'progress.at', 64), phase: text(row.phase, 'progress.phase', 32), summary: text(row.summary, 'progress.summary', 4000) }
  })
  if (progress.length > 100) throw new TypeError(`node ${nodeId} has too much progress history`)
  return {
    id: nodeId,
    title: text(node.title, `node ${nodeId}.title`, 200),
    description: text(node.description ?? '', `node ${nodeId}.description`, 8000, { required: false }),
    roleId,
    dependsOn: [...new Set(stringArray(node.dependsOn ?? [], `node ${nodeId}.dependsOn`, { max: 100, itemMax: 128 }))],
    inputArtifacts: (node.inputArtifacts ?? []).map((item, artifactIndex) => normalizeArtifact(item, `node ${nodeId}.inputArtifacts[${artifactIndex}]`)),
    outputContract: text(node.outputContract ?? '', `node ${nodeId}.outputContract`, 4000, { required: false }),
    acceptance: stringArray(node.acceptance ?? [], `node ${nodeId}.acceptance`, { min: 1, max: 50 }),
    gates,
    status,
    attempt,
    workerSessionId: optionalText(node.workerSessionId, `node ${nodeId}.workerSessionId`, 256),
    collabTaskId: optionalText(node.collabTaskId, `node ${nodeId}.collabTaskId`, 256),
    dispatchIntent: normalizeDispatchIntent(node.dispatchIntent, nodeId),
    ...(node.result ? { result: normalizeResult(node.result, nodeId) } : {}),
    progress,
  }
}

export function topologicalOrder(nodes) {
  if (!Array.isArray(nodes)) throw new TypeError('nodes must be an array')
  const byId = new Map(nodes.map(node => [node.id, node]))
  const marks = new Map()
  const ordered = []
  function visit(node) {
    const mark = marks.get(node.id)
    if (mark === 'visiting') throw new TypeError(`DAG contains a dependency cycle at ${node.id}`)
    if (mark === 'done') return
    marks.set(node.id, 'visiting')
    for (const dependency of node.dependsOn ?? []) {
      const parent = byId.get(dependency)
      if (!parent) throw new TypeError(`node ${node.id} depends on missing node ${dependency}`)
      visit(parent)
    }
    marks.set(node.id, 'done')
    ordered.push(node.id)
  }
  for (const node of nodes) visit(node)
  return ordered
}

export function validatePlan(input) {
  const plan = plainObject(input, 'plan')
  const allowed = new Set(['id', 'title', 'goal', 'repoPath', 'status', 'version', 'createdAt', 'updatedAt', 'routerSessionId', 'nodes', 'requestId', 'requestOwnerSessionId', 'baseTaskId', 'requireFinalApproval', 'workflowSnapshot'])
  for (const key of Object.keys(plan)) if (!allowed.has(key)) throw new TypeError(`unknown plan field: ${key}`)
  const workflowSnapshot = plan.workflowSnapshot === undefined ? undefined : normalizeWorkflowSnapshot(plan.workflowSnapshot)
  const allowedRoleIds = workflowSnapshot?.roles.map(role => role.id) ?? allWorkerRoleIds()
  const repoPath = text(plan.repoPath, 'plan.repoPath', 4096)
  if (!path.isAbsolute(repoPath)) throw new TypeError('plan.repoPath must be absolute')
  const nodes = plan.nodes
  if (!Array.isArray(nodes) || nodes.length < 1 || nodes.length > 100) throw new TypeError('plan.nodes must contain 1 to 100 nodes')
  const normalizedNodes = nodes.map((node, index) => normalizeNode(node, index, allowedRoleIds))
  if (new Set(normalizedNodes.map(node => node.id)).size !== normalizedNodes.length) throw new TypeError('plan node ids must be unique')
  topologicalOrder(normalizedNodes)
  const status = plan.status ?? 'draft'
  if (!PLAN_STATUSES.includes(status)) throw new TypeError('plan.status is invalid')
  const version = plan.version ?? 1
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError('plan.version must be a positive safe integer')
  const requireFinalApproval = plan.requireFinalApproval ?? false
  if (typeof requireFinalApproval !== 'boolean') throw new TypeError('plan.requireFinalApproval must be boolean')
  const createdAt = text(plan.createdAt ?? new Date().toISOString(), 'plan.createdAt', 64)
  return {
    id: id(plan.id ?? `plan-${randomUUID()}`, 'plan.id'),
    title: text(plan.title, 'plan.title', 200),
    goal: text(plan.goal, 'plan.goal', 8000),
    repoPath,
    status,
    version,
    createdAt,
    updatedAt: text(plan.updatedAt ?? createdAt, 'plan.updatedAt', 64),
    routerSessionId: optionalText(plan.routerSessionId, 'plan.routerSessionId', 256),
    requestId: optionalText(plan.requestId, 'plan.requestId', 256),
    requestOwnerSessionId: optionalText(plan.requestOwnerSessionId, 'plan.requestOwnerSessionId', 256),
    baseTaskId: optionalText(plan.baseTaskId, 'plan.baseTaskId', 256),
    requireFinalApproval,
    ...(workflowSnapshot ? { workflowSnapshot } : {}),
    nodes: normalizedNodes,
  }
}

export function createPlan(input) {
  const plan = plainObject(input, 'plan input')
  return validatePlan({ ...plan, id: plan.id ?? `plan-${randomUUID()}`, status: 'draft', version: 1, nodes: plan.nodes?.map(node => ({ ...node, status: 'planned' })) })
}

export function transitionPlan(planInput, nextStatus) {
  const plan = validatePlan(planInput)
  if (!PLAN_TRANSITIONS[plan.status].includes(nextStatus)) throw new TypeError(`plan cannot transition from ${plan.status} to ${nextStatus}`)
  return { ...plan, status: nextStatus, version: plan.version + 1, updatedAt: new Date().toISOString() }
}

export function transitionNode(nodeInput, nextStatus) {
  const node = normalizeNode(nodeInput, 0)
  if (!NODE_TRANSITIONS[node.status].includes(nextStatus)) throw new TypeError(`node ${node.id} cannot transition from ${node.status} to ${nextStatus}`)
  return { ...node, status: nextStatus }
}

export function approvePlan(planInput) {
  const plan = transitionPlan(planInput, 'active')
  plan.nodes = plan.nodes.map(node => ({
    ...node,
    status: node.dependsOn.length ? 'waitingDeps' : 'ready',
  }))
  return plan
}

export function readyNodeIds(planInput) {
  const plan = validatePlan(planInput)
  if (plan.status !== 'active') return []
  const byId = new Map(plan.nodes.map(node => [node.id, node]))
  return topologicalOrder(plan.nodes).filter(nodeId => {
    const node = byId.get(nodeId)
    return (node.status === 'ready' || node.status === 'rework')
      && node.dependsOn.every(dependency => byId.get(dependency)?.status === 'done')
  })
}

export function refreshNodeReadiness(planInput) {
  const plan = validatePlan(planInput)
  if (plan.status !== 'active') return plan
  const byId = new Map(plan.nodes.map(node => [node.id, node]))
  plan.nodes = plan.nodes.map(node => {
    if (node.status !== 'waitingDeps' && node.status !== 'planned') return node
    const ready = node.dependsOn.every(dependency => byId.get(dependency)?.status === 'done')
    return { ...node, status: ready ? 'ready' : 'waitingDeps' }
  })
  return plan
}

function settleCompletedPlan(plan) {
  Object.assign(plan, refreshNodeReadiness(plan))
  if (plan.status === 'active' && plan.nodes.every(node => node.status === 'done' || node.status === 'cancelled')) {
    Object.assign(plan, transitionPlan(plan, plan.requireFinalApproval ? 'awaitingFinalApproval' : 'completed'))
  }
}

export function createInitialState() {
  return {
    schemaVersion: 1, lastSeq: 0, plans: [], planningRequests: [],
    approvalDecisions: [], finalApprovalDecisions: [], taskEventCursor: 0,
  }
}

export function reduceJingweiEvent(inputState, eventInput) {
  const state = plainObject(clone(inputState), 'state')
  const event = plainObject(eventInput, 'event')
  if (state.schemaVersion !== 1 || !Number.isSafeInteger(state.lastSeq) || state.lastSeq < 0 || !Array.isArray(state.plans)) {
    throw new TypeError('Jingwei state is invalid')
  }
  if (!Number.isSafeInteger(event.seq) || event.seq !== state.lastSeq + 1) throw new TypeError('event sequence is not contiguous')
  const type = text(event.type, 'event.type', 64)
  const data = plainObject(event.data, 'event.data')
  const plans = state.plans.map(validatePlan)
  const requests = state.planningRequests ?? []
  const decisions = state.approvalDecisions ?? []
  const finalApprovalDecisions = state.finalApprovalDecisions ?? []
  let cursor = state.taskEventCursor ?? 0
  const findPlan = planId => {
    const plan = plans.find(row => row.id === planId)
    if (!plan) throw new TypeError(`unknown plan ${planId}`)
    return plan
  }
  const findRequest = requestId => {
    const request = requests.find(row => row.requestId === requestId)
    if (!request) throw new TypeError(`unknown planning request ${requestId}`)
    return request
  }
  const findNode = (planId, nodeId) => {
    const plan = findPlan(planId)
    const node = plan.nodes.find(row => row.id === nodeId)
    if (!node) throw new TypeError(`unknown node ${nodeId}`)
    return { plan, node }
  }
  const finish = () => ({ ...state, lastSeq: event.seq, plans, planningRequests: requests, approvalDecisions: decisions, finalApprovalDecisions, taskEventCursor: cursor })
  if (type === 'planning.requested') {
    const request = {
      requestId: text(data.requestId, 'requestId', 160), ownerSessionId: text(data.ownerSessionId, 'ownerSessionId', 256),
      repoPath: text(data.repoPath, 'repoPath', 4096), goal: text(data.goal, 'goal', 8000),
      routerSessionId: optionalText(data.routerSessionId, 'routerSessionId', 256),
      requireFinalApproval: data.requireFinalApproval ?? false,
      ...(data.workflowSnapshot === undefined ? {} : { workflowSnapshot: normalizeWorkflowSnapshot(data.workflowSnapshot) }),
    }
    if (typeof request.requireFinalApproval !== 'boolean') throw new TypeError('planning requireFinalApproval must be boolean')
    if (!path.isAbsolute(request.repoPath)) throw new TypeError('planning repoPath must be absolute')
    const existing = requests.find(row => row.requestId === request.requestId)
    if (existing) {
      if (existing.requireFinalApproval === undefined) existing.requireFinalApproval = false
      if (Object.keys(request).some(key => JSON.stringify(existing[key]) !== JSON.stringify(request[key]))) throw new TypeError('planning request owner or content conflict')
    } else requests.push({ ...request, status: 'requested', createdAt: event.at, taskId: '', planId: '' })
  } else if (type === 'planning.task.linked') {
    const request = findRequest(data.requestId)
    const taskId = text(data.taskId, 'taskId', 256)
    if (request.taskId && request.taskId !== taskId) throw new TypeError('planning task linkage conflict')
    request.taskId = taskId
    if (request.planId) {
      const plan = findPlan(request.planId)
      plan.baseTaskId = taskId
      request.submission = JSON.stringify(plan)
    } else request.status = 'planning'
  } else if (type === 'planning.submitted') {
    const request = findRequest(data.requestId)
    if (request.ownerSessionId !== data.ownerSessionId) throw new TypeError('planning submission owner conflict')
    const plan = validatePlan({
      ...data.plan,
      createdAt: data.plan?.createdAt ?? event.at,
      updatedAt: data.plan?.updatedAt ?? data.plan?.createdAt ?? event.at,
      requestId: request.requestId,
      requestOwnerSessionId: request.ownerSessionId,
      baseTaskId: request.taskId,
      requireFinalApproval: request.requireFinalApproval ?? false,
      routerSessionId: request.routerSessionId,
      ...(request.workflowSnapshot ? { workflowSnapshot: request.workflowSnapshot } : {}),
    })
    if (path.resolve(plan.repoPath) !== path.resolve(request.repoPath)) throw new TypeError('planning submission repository conflict')
    if (request.planId) {
      if (request.planId !== plan.id || request.submission !== JSON.stringify(plan)) throw new TypeError('planning submission content conflict')
    } else {
      if (plans.some(row => row.id === plan.id)) throw new TypeError(`plan ${plan.id} already exists`)
      plans.push(plan)
      request.planId = plan.id
      request.status = 'submitted'
      request.submission = JSON.stringify(plan)
    }
  } else if (type === 'plan.approval.decided') {
    const plan = findPlan(data.planId)
    const decision = {
      planId: plan.id, decisionId: text(data.decisionId, 'decisionId', 160),
      actorSessionId: text(data.actorSessionId, 'actorSessionId', 256),
      decision: text(data.decision, 'decision', 16), reason: optionalText(data.reason, 'reason', 2000),
    }
    if (!['approve', 'reject'].includes(decision.decision)) throw new TypeError('approval decision is invalid')
    if (plan.requestOwnerSessionId && plan.requestOwnerSessionId !== decision.actorSessionId) throw new TypeError('approval actor must be the plan owner')
    if (finalApprovalDecisions.some(row => row.decisionId === decision.decisionId)) throw new TypeError('approval decisionId conflicts across stages')
    const existing = decisions.find(row => row.decisionId === decision.decisionId)
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(decision)) throw new TypeError('approval decision conflict')
    } else {
      if (plan.status !== 'awaitingApproval') throw new TypeError('plan is not awaiting approval')
      Object.assign(plan, decision.decision === 'approve' ? approvePlan(plan) : transitionPlan(plan, 'cancelled'))
      decisions.push(decision)
    }
  } else if (type === 'plan.final.approval.decided') {
    const plan = findPlan(data.planId)
    const decision = {
      planId: plan.id, decisionId: text(data.decisionId, 'decisionId', 160),
      actorSessionId: text(data.actorSessionId, 'actorSessionId', 256),
      decision: text(data.decision, 'decision', 16), reason: optionalText(data.reason, 'reason', 2000),
    }
    if (!['approve', 'reject'].includes(decision.decision)) throw new TypeError('final approval decision is invalid')
    if (plan.requestOwnerSessionId && plan.requestOwnerSessionId !== decision.actorSessionId) throw new TypeError('final approval actor must be the plan owner')
    if (decisions.some(row => row.decisionId === decision.decisionId)) throw new TypeError('final approval decisionId conflicts across stages')
    const existing = finalApprovalDecisions.find(row => row.decisionId === decision.decisionId)
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(decision)) throw new TypeError('final approval decision conflict')
    } else {
      if (plan.status !== 'awaitingFinalApproval') throw new TypeError('plan is not awaiting final approval')
      Object.assign(plan, decision.decision === 'approve' ? transitionPlan(plan, 'completed') : transitionPlan(plan, 'cancelled'))
      finalApprovalDecisions.push(decision)
    }
  } else if (type === 'node.dispatch.intent') {
    const { plan, node } = findNode(data.planId, data.nodeId)
    const attempt = data.attempt
    const requestId = text(data.requestId, 'requestId', 160)
    const workerSessionId = text(data.workerSessionId, 'workerSessionId', 256)
    if (node.dispatchIntent?.attempt === attempt) {
      if (node.dispatchIntent.requestId !== requestId || node.dispatchIntent.workerSessionId !== workerSessionId) throw new TypeError('dispatch intent conflict')
    } else {
      if (plan.status !== 'active' || !['ready', 'rework'].includes(node.status)) throw new TypeError('node is not ready for dispatch')
      if (attempt !== node.attempt + 1) throw new TypeError('dispatch attempt must be contiguous')
      Object.assign(node, transitionNode(node, 'queued'), {
        attempt, workerSessionId, collabTaskId: '', dispatchIntent: { attempt, requestId, workerSessionId, at: event.at },
        gates: node.gates.map(gate => ({ ...gate, status: 'pending', evidence: '' })),
      })
      delete node.result
    }
  } else if (type === 'node.task.linked') {
    const { node } = findNode(data.planId, data.nodeId)
    if (!node.dispatchIntent || node.dispatchIntent.attempt !== data.attempt || node.dispatchIntent.requestId !== data.requestId) throw new TypeError('node task does not match dispatch intent')
    const taskId = text(data.taskId, 'taskId', 256)
    if (node.collabTaskId && node.collabTaskId !== taskId) throw new TypeError('node task linkage conflict')
    if (!node.collabTaskId) Object.assign(node, transitionNode(node, 'running'), { collabTaskId: taskId })
  } else if (type === 'task.event.applied' || type === 'task.event.skipped') {
    const sourceSeq = data.sourceSeq
    if (!Number.isSafeInteger(sourceSeq) || sourceSeq < 1) throw new TypeError('sourceSeq must be positive')
    if (sourceSeq <= cursor) return finish()
    if (sourceSeq !== cursor + 1) throw new TypeError('source event cursor sequence is not contiguous')
    if (type === 'task.event.applied') {
      const external = plainObject(data.taskEvent, 'taskEvent')
      if (external.seq !== sourceSeq) throw new TypeError('taskEvent seq does not match sourceSeq')
      const taskId = text(external.taskId, 'taskEvent.taskId', 256)
      const linked = plans.flatMap(plan => plan.nodes.map(node => ({ plan, node }))).find(row => row.node.collabTaskId === taskId)
      const planning = requests.find(request => request.taskId === taskId)
      if (!linked && !planning) throw new TypeError('task event is not linked to Jingwei')
      if (linked) {
        const { node } = linked
        const payload = plainObject(external.data, 'taskEvent.data')
        if (external.type === 'task.progress' && node.status === 'running') {
          node.progress = [...node.progress, { at: text(external.at, 'taskEvent.at', 64), phase: text(payload.phase, 'progress.phase', 32), summary: optionalText(payload.summary, 'progress.summary', 4000) }].slice(-100)
        } else if (external.type === 'task.completed') {
          if (!data.taskResult) throw new TypeError('task.completed requires the full taskResult')
          if (node.status === 'running' || node.status === 'blocked') {
            node.result = normalizeResult(data.taskResult, node.id)
            node.status = node.gates.length ? 'awaitingGate' : 'done'
            if (node.status === 'done') settleCompletedPlan(linked.plan)
          }
        } else if (['task.delivery-unknown', 'task.failed', 'task.cancelled'].includes(external.type) && ['running', 'queued'].includes(node.status)) {
          node.status = 'blocked'
        } else if (external.type === 'task.recovered' && payload.toStatus === 'queued' && node.status === 'blocked') node.status = 'running'
      } else if (!planning.planId) {
        if (external.type === 'task.completed') {
          planning.status = 'awaitingSubmission'
          planning.result = data.taskResult ? clone(data.taskResult) : clone(external.data)
        } else if (['task.failed', 'task.delivery-unknown', 'task.cancelled'].includes(external.type)) planning.status = 'blocked'
      }
    }
    cursor = sourceSeq
  } else if (type === 'plan.created') {
    const plan = validatePlan({
      ...data.plan,
      createdAt: data.plan?.createdAt ?? event.at,
      updatedAt: data.plan?.updatedAt ?? data.plan?.createdAt ?? event.at,
    })
    if (plans.some(row => row.id === plan.id)) throw new TypeError(`plan ${plan.id} already exists`)
    plans.push(plan)
  } else if (type === 'plan.approval.requested') {
    const plan = findPlan(data.planId)
    Object.assign(plan, transitionPlan(plan, 'awaitingApproval'))
  } else if (type === 'plan.approved') {
    const plan = findPlan(data.planId)
    Object.assign(plan, approvePlan(plan))
  } else if (type === 'plan.status.changed') {
    const plan = findPlan(data.planId)
    Object.assign(plan, transitionPlan(plan, data.status))
  } else if (type === 'node.status.changed') {
    const plan = findPlan(data.planId)
    const index = plan.nodes.findIndex(node => node.id === data.nodeId)
    if (index < 0) throw new TypeError(`unknown node ${data.nodeId}`)
    plan.nodes[index] = transitionNode(plan.nodes[index], data.status)
  } else if (type === 'node.dispatched') {
    const plan = findPlan(data.planId)
    const index = plan.nodes.findIndex(node => node.id === data.nodeId)
    if (index < 0) throw new TypeError(`unknown node ${data.nodeId}`)
    const node = transitionNode(plan.nodes[index], 'running')
    node.collabTaskId = text(data.taskId, 'event.data.taskId', 256)
    node.workerSessionId = text(data.workerSessionId, 'event.data.workerSessionId', 256)
    node.attempt = Number.isSafeInteger(data.attempt) && data.attempt > 0 ? data.attempt : node.attempt + 1
    plan.nodes[index] = node
  } else if (type === 'node.progress') {
    const plan = findPlan(data.planId)
    const index = plan.nodes.findIndex(node => node.id === data.nodeId)
    if (index < 0) throw new TypeError(`unknown node ${data.nodeId}`)
    const node = plan.nodes[index]
    if (node.status !== 'running') throw new TypeError(`node ${node.id} is not running`)
    const progress = [...node.progress, {
      at: text(data.at, 'event.data.at', 64),
      phase: text(data.phase, 'event.data.phase', 32),
      summary: text(data.summary, 'event.data.summary', 4000),
    }].slice(-100)
    plan.nodes[index] = { ...node, progress }
  } else if (type === 'node.result') {
    const plan = findPlan(data.planId)
    const index = plan.nodes.findIndex(node => node.id === data.nodeId)
    if (index < 0) throw new TypeError(`unknown node ${data.nodeId}`)
    const node = transitionNode(plan.nodes[index], 'awaitingGate')
    node.result = normalizeResult(data.result, node.id)
    if (node.gates.length === 0) node.status = 'done'
    plan.nodes[index] = node
    if (node.status === 'done') settleCompletedPlan(plan)
  } else if (type === 'node.gate.result') {
    const plan = findPlan(data.planId)
    const index = plan.nodes.findIndex(node => node.id === data.nodeId)
    if (index < 0) throw new TypeError(`unknown node ${data.nodeId}`)
    const node = plan.nodes[index]
    if (node.status !== 'awaitingGate') throw new TypeError(`node ${node.id} is not awaiting a gate`)
    const gate = node.gates.find(row => row.id === data.gateId)
    if (!gate) throw new TypeError(`unknown gate ${data.gateId}`)
    const gateStatus = text(data.status, 'event.data.status', 32)
    if (!GATE_STATUSES.includes(gateStatus) || ['pending', 'running'].includes(gateStatus)) throw new TypeError('gate result status is invalid')
    const gates = node.gates.map(row => row.id === gate.id ? { ...row, status: gateStatus, evidence: optionalText(data.evidence, 'event.data.evidence', 4000) } : row)
    const failed = gates.some(row => row.required && ['failed', 'rejected'].includes(row.status))
    const settled = gates.every(row => ['passed', 'failed', 'approved', 'rejected', 'skipped'].includes(row.status))
    const retryAllowed = data.retryAllowed ?? true
    if (typeof retryAllowed !== 'boolean') throw new TypeError('retryAllowed must be boolean')
    const status = !settled ? 'awaitingGate' : failed ? (retryAllowed ? 'rework' : 'blocked') : 'done'
    plan.nodes[index] = { ...node, gates, status }
    if (status === 'done') settleCompletedPlan(plan)
  } else {
    throw new TypeError(`unknown Jingwei event type: ${type}`)
  }
  return finish()
}
