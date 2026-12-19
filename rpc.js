import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { normalizeSettings } from './settings.js'
import { listWorkflowPresets } from './role-presets/index.js'

const MAX_JSON_BYTES = 256 * 1024
const ENDPOINTS = Object.freeze([
  'styles', 'snapshot', 'events/summary', 'settings/lock', 'settings/get', 'settings/update', 'planning/request',
  'plan/decision', 'gate/decision', 'node/recover',
])
const INVALID_RPC_ID = 'invalid-request'

function rpcError(code, message, status) {
  return Object.assign(new Error(message), { rpcCode: code, httpStatus: status })
}

function check(condition, message, code = 'invalid-input') {
  if (!condition) throw rpcError(code, message)
}

function fields(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).every(key => allowed.includes(key)), '请求字段不符合要求。')
}

function text(value, key, limit, optional = false) {
  check(typeof value === 'string' && value.length <= limit && !value.includes('\0')
    && (optional || value.trim().length > 0), `${key} 格式或长度不正确。`)
  return value.trim()
}

function sessionId(value) {
  const id = text(value, 'sourceSessionId', 256)
  check(/^session-[\w.-]+$/.test(id), '需要主会话 ID。', 'source-unavailable')
  return id
}

function requestRpcId(body) {
  return typeof body?.rpcId === 'string' && body.rpcId.length > 0
    && body.rpcId.length <= 256 && !body.rpcId.includes('\0') ? body.rpcId : INVALID_RPC_ID
}

function response(rpcId, result, status = 200) {
  return Response.json({ type: 'server-response', rpcId, result }, { status })
}

function failure(rpcId, code, message, status = 200) {
  return response(rpcId, { ok: false, error: { code, message, details: {} } }, status)
}

function assertActive(signal) {
  if (signal?.aborted) throw rpcError('aborted', '请求已取消。')
}

async function readyWithSignal(ready, signal) {
  assertActive(signal)
  if (!signal) return ready
  let onAbort
  const aborted = new Promise((resolve, reject) => {
    onAbort = () => reject(rpcError('aborted', '请求已取消。'))
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
  try {
    return await Promise.race([Promise.resolve(ready), aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function readJson(request) {
  const declared = request.headers.get('content-length')
  if (declared && /^\d+$/.test(declared) && Number(declared) > MAX_JSON_BYTES) {
    throw rpcError('payload-too-large', '请求 JSON 超过 256 KiB。', 413)
  }
  const reader = request.body?.getReader()
  if (!reader) throw rpcError('invalid-json', '请求体不是有效 JSON。', 400)
  const chunks = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_JSON_BYTES) {
        await reader.cancel().catch(() => {})
        throw rpcError('payload-too-large', '请求 JSON 超过 256 KiB。', 413)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw rpcError('invalid-json', '请求体不是有效 JSON。', 400)
  }
}

function hostService(ctx, key) {
  try { return ctx.get(key) } catch { return undefined }
}

function canonicalPath(value) {
  const result = path.normalize(path.resolve(value))
  return process.platform === 'win32' ? result.toLowerCase() : result
}

async function resolveSourceAgent(ctx, sourceId, repoPath) {
  let agent
  const agents = hostService(ctx, 'agents')
  try { agent = await agents?.get?.(sourceId) } catch {}
  if (!agent) {
    try { agent = await hostService(ctx, 'sessionController')?.resolveAgent?.(sourceId) } catch {}
  }
  const session = agent?.session
  const header = session?.header
  check(agent?.id === sourceId && session && header && typeof header === 'object'
    && (session.id === undefined || session.id === sourceId)
    && (header.id === undefined || header.id === sourceId)
    && header.origin !== 'subagent' && session.origin !== 'subagent'
    && !header.parentSessionId && !session.parentSessionId
    && !(Number(header.delegationDepth) > 0), '来源必须是可核实的主会话。', 'source-unavailable')
  let cwd
  try { cwd = hostService(ctx, 'workingDirectory')?.get?.(session) } catch {}
  if (typeof cwd !== 'string' || !cwd.trim()) cwd = header.cwd
  check(typeof cwd === 'string' && cwd.trim() && typeof repoPath === 'string' && repoPath
    && canonicalPath(cwd) === canonicalPath(repoPath), '来源会话工作目录与仓库设置不一致。', 'source-unavailable')
  return agent
}

async function verifiedSource(ctx, runtime, sourceId) {
  const settings = normalizeSettings(await runtime.getSettings())
  const agent = await resolveSourceAgent(ctx, sourceId, settings.repoPath)
  return { agent, id: agent.id }
}

async function dispatch(ctx, runtime, endpoint, payload, signal) {
  switch (endpoint) {
    case 'styles':
      check(payload === null, '读取样式无需参数。')
      return readFile(new URL('./client.css', import.meta.url), 'utf8')
    case 'snapshot': {
      if (payload !== null) fields(payload, ['sourceSessionId'])
      if (payload?.sourceSessionId == null) return { plans: [], planningRequests: [], roleSessions: [], lastSeq: 0, taskEventCursor: 0 }
      const { id } = await verifiedSource(ctx, runtime, sessionId(payload.sourceSessionId))
      assertActive(signal)
      return runtime.snapshot({ sourceSessionId: id })
    }
    case 'events/summary': {
      fields(payload, ['sourceSessionId', 'planId', 'after', 'limit'])
      const sourceSessionId = sessionId(payload.sourceSessionId)
      const { id } = await verifiedSource(ctx, runtime, sourceSessionId)
      const after = payload.after ?? 0
      const limit = payload.limit ?? 50
      check(Number.isSafeInteger(after) && after >= 0, 'after 必须为非负安全整数。')
      check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, 'limit 必须为 1 到 100 的整数。')
      const planId = payload.planId === undefined ? undefined : text(payload.planId, 'planId', 256)
      assertActive(signal)
      return runtime.eventSummary({ sourceSessionId: id, ...(planId ? { planId } : {}), after, limit })
    }
    case 'settings/lock': {
      check(payload === null, '读取执行锁无需参数。')
      return runtime.settingsLock()
    }
    case 'settings/get': {
      check(payload === null, '读取设置无需参数。')
      return {
        settings: await runtime.getSettings(),
        providers: [],
        presets: [],
        rolePresets: listWorkflowPresets(),
      }
    }
    case 'settings/update': {
      fields(payload, ['settings'])
      let settings
      try { settings = normalizeSettings(payload.settings) } catch (error) {
        throw rpcError('invalid-input', error?.message ?? '设置内容不符合要求。')
      }
      assertActive(signal)
      return {
        settings: await runtime.updateSettings(settings),
        providers: [],
        presets: [],
        rolePresets: listWorkflowPresets(),
      }
    }
    case 'planning/request': {
      fields(payload, ['sourceSessionId', 'requestId', 'goal'])
      const sourceId = sessionId(payload.sourceSessionId)
      const requestId = text(payload.requestId, 'requestId', 160)
      const goal = text(payload.goal, 'goal', 24_000)
      const { agent } = await verifiedSource(ctx, runtime, sourceId)
      assertActive(signal)
      return runtime.requestPlan({ requestId, goal }, { agent, signal })
    }
    case 'plan/decision': {
      fields(payload, ['sourceSessionId', 'planId', 'decision', 'decisionId', 'reason', 'phase'])
      const sourceId = sessionId(payload.sourceSessionId)
      const { id } = await verifiedSource(ctx, runtime, sourceId)
      const decision = text(payload.decision, 'decision', 16)
      check(decision === 'approve' || decision === 'reject', '计划决策需为 approve 或 reject。')
      const phase = payload.phase === undefined ? undefined : text(payload.phase, 'phase', 16)
      check(phase === undefined || phase === 'initial' || phase === 'final', '审批阶段需为 initial 或 final。')
      const args = {
        sourceSessionId: id,
        planId: text(payload.planId, 'planId', 256),
        decision,
        decisionId: text(payload.decisionId, 'decisionId', 160),
        ...(phase === undefined ? {} : { phase }),
        ...(payload.reason === undefined ? {} : { reason: text(payload.reason, 'reason', 2000, true) }),
      }
      assertActive(signal)
      return runtime.decidePlan(args, { kind: 'human', sessionId: id })
    }
    case 'gate/decision': {
      fields(payload, ['sourceSessionId', 'planId', 'nodeId', 'gateId', 'decision', 'decisionId', 'reason'])
      const sourceId = sessionId(payload.sourceSessionId)
      const { id } = await verifiedSource(ctx, runtime, sourceId)
      const args = {
        sourceSessionId: id,
        planId: text(payload.planId, 'planId', 256),
        nodeId: text(payload.nodeId, 'nodeId', 256),
        gateId: text(payload.gateId, 'gateId', 256),
        decision: text(payload.decision, 'decision', 64),
        decisionId: text(payload.decisionId, 'decisionId', 160),
        ...(payload.reason === undefined ? {} : { reason: text(payload.reason, 'reason', 2000, true) }),
      }
      assertActive(signal)
      return runtime.decideGate(args, { kind: 'human', sessionId: id })
    }
    case 'node/recover': {
      fields(payload, ['sourceSessionId', 'planId', 'nodeId', 'action', 'confirmedSafe'])
      const sourceId = sessionId(payload.sourceSessionId)
      const { id } = await verifiedSource(ctx, runtime, sourceId)
      const action = text(payload.action, 'action', 16)
      check(action === 'retry' || action === 'abandon', '恢复操作需为 retry 或 abandon。')
      check(payload.confirmedSafe === true, '恢复操作必须确认协作者已停止。')
      const args = {
        sourceSessionId: id,
        planId: text(payload.planId, 'planId', 256),
        nodeId: text(payload.nodeId, 'nodeId', 256),
        action,
        confirmedSafe: true,
      }
      assertActive(signal)
      return runtime.recoverNode(args, { kind: 'human', sessionId: id })
    }
    default:
      throw rpcError('unknown-endpoint', '未知的经纬接口。')
  }
}

async function handleFetch(ctx, runtime, endpoint, ready, request) {
  const rpcIdFallback = INVALID_RPC_ID
  if (request.method !== 'POST') return failure(rpcIdFallback, 'method-not-allowed', '接口只接受 POST。', 405)
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'application/json') {
    return failure(rpcIdFallback, 'invalid-content-type', '请求类型必须为 application/json。', 415)
  }
  let body
  try {
    body = await readJson(request)
  } catch (error) {
    return failure(rpcIdFallback, error?.rpcCode ?? 'invalid-json', error?.message ?? '请求体不是有效 JSON。', error?.httpStatus ?? 400)
  }
  const rpcId = requestRpcId(body)
  try {
    fields(body, ['type', 'rpcId', 'method', 'payload'])
    check(body.type === 'client-request' && rpcId !== INVALID_RPC_ID
      && typeof body.method === 'string' && Object.hasOwn(body, 'payload'), 'client-request 消息格式不正确。')
  } catch (error) {
    return failure(rpcId, error?.rpcCode ?? 'invalid-request', error?.message ?? 'client-request 消息格式不正确。', 400)
  }
  if (body.method !== `jingwei/${endpoint}`) {
    return failure(rpcId, 'method-mismatch', '请求 method 与 endpoint 不一致。', 400)
  }
  try {
    await readyWithSignal(ready, request.signal)
    assertActive(request.signal)
    const value = await dispatch(ctx, runtime, endpoint, body.payload, request.signal)
    assertActive(request.signal)
    return response(rpcId, { ok: true, value })
  } catch (error) {
    const code = error?.rpcCode ?? 'operation-failed'
    const message = error?.rpcCode ? error.message : '操作未能确认，请刷新核对状态。'
    return failure(rpcId, code, message, error?.httpStatus ?? 200)
  }
}

export function registerRpc(ctx, runtime, ready = runtime.ready) {
  return ENDPOINTS.map(endpoint => ctx.connection.fetch.register({
    path: `/api/jingwei/${endpoint}`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: request => handleFetch(ctx, runtime, endpoint, ready, request),
  }))
}
