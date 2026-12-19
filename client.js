window.__ModuleLoader__.load({
  id: 'dsh-jingwei',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React
    const WORKSPACE_TABS = [['map', '经纬图'], ['workers', '百工'], ['rules', '绳墨']]
    const STATUS_LABELS = {
      draft: '草稿', awaitingApproval: '等待审批', awaitingFinalApproval: '等待最终审批', active: '进行中', blocked: '受阻',
      completed: '已完成', cancelled: '已取消', planned: '计划中', waitingDeps: '等待依赖',
      ready: '就绪', queued: '排队中', running: '运行中', awaitingGate: '等待门禁',
      rework: '返工中', done: '完成', pending: '待处理', passed: '通过', failed: '失败',
      awaitingHuman: '等待人工', approved: '已批准', rejected: '已拒绝', skipped: '已跳过',
      unknown: '未知',
    }

    function text(value) {
      if (value == null || value === '') return ''
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
      try { return JSON.stringify(value, null, 2) } catch { return String(value) }
    }

    function statusLabel(value) {
      if (typeof value !== 'string' || !value) return '状态未记录'
      return STATUS_LABELS[value] || value.replace(/([a-z])([A-Z])/g, '$1 $2')
    }

    function errorMessage(error) {
      return error?.message || String(error || '请求失败，请重试。')
    }

    function makeId() {
      try { return window.crypto.randomUUID() } catch { return `jw-${Date.now()}-${Math.random().toString(16).slice(2)}` }
    }

    function sourceSessionId(explicit, current) {
      if (typeof explicit === 'string' && explicit.trim()) return explicit.trim()
      try {
        const snapshot = current?.getSnapshot?.()
        return typeof snapshot?.key === 'string' ? snapshot.key : ''
      } catch { return '' }
    }

    function createApi(call) {
      async function request(endpoint, payload) {
        const result = await call('/api', `jingwei/${endpoint}`, payload)
        const value = result?.value
        if (result?.ok !== true || value?.ok === false || value?.error) {
          const error = result?.error || value?.error
          throw new Error(typeof error === 'string' ? error : error?.message || '经纬请求失败，请重试。')
        }
        if (endpoint === 'styles' && typeof value !== 'string') throw new Error('经纬样式回执无效。')
        return value
      }
      return {
        styles: () => request('styles', null),
        snapshot: source => request('snapshot', source ? { sourceSessionId: source } : null),
        eventSummary: payload => request('events/summary', payload),
        settingsLock: () => request('settings/lock', null),
        getSettings: () => request('settings/get', null),
        updateSettings: settings => request('settings/update', { settings }),
        planningRequest: payload => request('planning/request', payload),
        planDecision: payload => request('plan/decision', payload),
        gateDecision: payload => request('gate/decision', payload),
        recoverNode: payload => request('node/recover', payload),
      }
    }

    function optionsFrom(rows) {
      if (!Array.isArray(rows)) return []
      return rows.map(row => {
        if (typeof row === 'string') return { id: row, label: row, raw: row }
        if (!row || typeof row !== 'object') return null
        const id = row.id ?? row.value ?? row.name ?? row.key ?? ''
        if (!id) return null
        return { id: String(id), label: String(row.label ?? row.title ?? row.name ?? id), raw: row }
      }).filter(Boolean)
    }

    function modelOptions(providers, providerId) {
      const provider = optionsFrom(providers).find(row => row.id === providerId)?.raw
      const models = Array.isArray(provider?.models) ? provider.models : []
      return optionsFrom(models)
    }

    function safeArtifactUrl(value) {
      if (typeof value !== 'string') return ''
      const candidate = value.trim()
      return /^https?:\/\/[^\s]+$/i.test(candidate) ? candidate : ''
    }

    function preserveRuntimePreferences(template, current) {
      if (!template || !current) return template
      return { ...template, provider: current.provider || '', model: current.model || '', presetId: current.presetId || 'dsh-stack' }
    }

    function instantiatePresetRoles(preset, currentRoles) {
      const currentById = new Map((Array.isArray(currentRoles) ? currentRoles : []).filter(role => role?.id).map(role => [role.id, role]))
      return (Array.isArray(preset?.roles) ? preset.roles : []).map(role => preserveRuntimePreferences({ ...role, rules: Array.isArray(role.rules) ? [...role.rules] : [], skills: Array.isArray(role.skills) ? [...role.skills] : [], writeScopes: Array.isArray(role.writeScopes) ? [...role.writeScopes] : [] }, currentById.get(role.id)))
    }

    function isConfigurationLocked(snapshot) {
      return snapshot?.configurationLocked !== false
    }

    function workflowSnapshotForPlan(plan, roleProfiles) {
      if (plan?.workflowSnapshot && typeof plan.workflowSnapshot === 'object') return plan.workflowSnapshot
      return { legacy: true, roles: Array.isArray(roleProfiles) ? roleProfiles : [], phases: [] }
    }

    function parseLines(value) {
      return String(value).split(/\r?\n/).map(item => item.trim()).filter(Boolean)
    }

    function lines(value) {
      return Array.isArray(value) ? value.join('\n') : ''
    }

    function orderedNodes(nodes) {
      if (!Array.isArray(nodes)) return []
      const remaining = [...nodes]
      const ids = new Set(remaining.map(node => node?.id).filter(Boolean))
      const seen = new Set()
      const ordered = []
      while (remaining.length) {
        const index = remaining.findIndex(node =>
          (Array.isArray(node?.dependsOn) ? node.dependsOn : []).every(id => !ids.has(id) || seen.has(id)))
        const [node] = remaining.splice(index < 0 ? 0 : index, 1)
        ordered.push(node)
        if (node?.id) seen.add(node.id)
      }
      return ordered
    }

    function WorkspaceIcon({ id }) {
      const common = { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' }
      if (id === 'map') return h('svg', common,
        h('path', { d: 'M3 6.5 8.5 4l7 2.5L21 4v13.5L15.5 20l-7-2.5L3 20z' }),
        h('path', { d: 'M8.5 4v13.5M15.5 6.5V20M5.5 8l2-1M17 10h2' }),
        h('circle', { cx: 12, cy: 11, r: 1.6 }))
      if (id === 'workers') return h('svg', common,
        h('circle', { cx: 8, cy: 7, r: 3 }), h('path', { d: 'M2.8 19v-1.5a5.2 5.2 0 0 1 10.4 0V19z' }),
        h('path', { d: 'm16 7 1.2-1.2 3 3L17 12l-3-3 1-1M14 11l-2 2' }))
      return h('svg', common,
        h('path', { d: 'M4 5h16M4 12h16M4 19h16' }),
        h('path', { d: 'M8 3v4M15 10v4M11 17v4' }),
        h('circle', { cx: 8, cy: 5, r: 1.4 }), h('circle', { cx: 15, cy: 12, r: 1.4 }), h('circle', { cx: 11, cy: 19, r: 1.4 }))
    }

    const ATTENTION_PLAN_STATUSES = new Set(['awaitingApproval', 'awaitingFinalApproval', 'blocked'])
    const HISTORY_STATUSES = new Set(['completed', 'cancelled', 'done', 'rejected'])
    const ATTENTION_REQUEST_STATUSES = new Set(['awaitingSubmission', 'blocked', 'failed', 'error'])

    function categoryForPlan(plan) {
      if (ATTENTION_PLAN_STATUSES.has(plan?.status)
        || (Array.isArray(plan?.nodes) && plan.nodes.some(node => node?.status === 'blocked'
          || (Array.isArray(node?.gates) && node.gates.some(gate => ['human', 'review'].includes(gate?.type) && ['pending', 'awaitingHuman'].includes(gate.status)))))) return 'attention'
      return HISTORY_STATUSES.has(plan?.status) ? 'history' : 'inProgress'
    }

    function categoryForRequest(request) {
      if (ATTENTION_REQUEST_STATUSES.has(request?.status)) return 'attention'
      return HISTORY_STATUSES.has(request?.status) ? 'history' : 'inProgress'
    }

    function urgencyForPlan(plan) {
      if (plan?.status === 'blocked' || (Array.isArray(plan?.nodes) && plan.nodes.some(node => node?.status === 'blocked'))) return 0
      if (['awaitingApproval', 'awaitingFinalApproval'].includes(plan?.status)) return 1
      if (Array.isArray(plan?.nodes) && plan.nodes.some(node => Array.isArray(node?.gates)
        && node.gates.some(gate => ['human', 'review'].includes(gate?.type) && ['pending', 'awaitingHuman'].includes(gate.status)))) return 2
      return 3
    }

    function urgencyForRequest(request) {
      return ['blocked', 'failed', 'error'].includes(request?.status) ? 0 : request?.status === 'awaitingSubmission' ? 3 : 4
    }

    function eventSequence(entity) {
      return Number.isSafeInteger(entity?.lastEvent?.seq) && entity.lastEvent.seq >= 0 ? entity.lastEvent.seq : 0
    }

    function recentEvent(...entities) {
      return entities.map(entity => entity?.lastEvent).filter(event => Number.isSafeInteger(event?.seq))
        .sort((left, right) => right.seq - left.seq)[0] || null
    }

    function categoryIncludes(category, value) {
      if (category === 'all') return true
      if (category === 'open') return value !== 'history'
      return category === value
    }

    function stableEntityId(entity) {
      return String(entity?.id || entity?.planId || entity?.requestId || '')
    }

    function sortEntities(left, right) {
      const rank = value => value === 'attention' ? 0 : value === 'inProgress' ? 1 : 2
      return rank(left.category) - rank(right.category)
        || (left.urgency ?? 3) - (right.urgency ?? 3)
        || right.sequence - left.sequence
        || left.id.localeCompare(right.id)
    }

    function StatusTag({ value }) {
      const key = typeof value === 'string' ? value : 'unknown'
      return h('span', { className: `jw-status jw-status-${key}`, 'data-status': key }, statusLabel(value))
    }

    function Panel({ title, note, className = '', children }) {
      return h('section', { className: `jw-panel ${className}` },
        h('header', { className: 'jw-panel-head' },
          h('h2', null, title), note && h('p', { className: 'jw-muted' }, note)),
        children)
    }

    function EmptyState({ title, detail }) {
      return h('div', { className: 'jw-empty', role: 'status' },
        h('span', { className: 'jw-empty-mark', 'aria-hidden': true }, '—'),
        h('h3', null, title), detail && h('p', null, detail))
    }

    function Styled({ api, children }) {
      const [css, setCss] = useState('')
      const [error, setError] = useState('')
      const [attempt, setAttempt] = useState(0)
      useEffect(() => {
        let alive = true
        api.styles().then(value => { if (alive) { setCss(value); setError('') } })
          .catch(reason => { if (alive) setError(errorMessage(reason)) })
        return () => { alive = false }
      }, [api, attempt])
      if (!css) {
        return error
          ? h('section', { className: 'jw-style-error', role: 'alert' },
            h('p', null, `无法载入经纬界面：${error}`),
            h('button', { type: 'button', onClick: () => { setError(''); setAttempt(value => value + 1) } }, '重试'))
          : h('p', { className: 'jw-loading', role: 'status' }, '正在载入经纬…')
      }
      return h(React.Fragment, null, h('style', { 'data-jingwei': true }, css), children)
    }

    function RouteNode({ node, index, nodeTitles, roleLabels = new Map(), sourceReady, busy, onGate, onRecover, onReject, rejectTarget, reason, setReason, safeNode, setSafeNode }) {
      const dependencies = Array.isArray(node?.dependsOn) ? node.dependsOn : []
      const progress = Array.isArray(node?.progress) ? node.progress : []
      const gates = Array.isArray(node?.gates) ? node.gates : []
      const result = node?.result || {}
      const checks = Array.isArray(result.checks) ? result.checks : []
      const artifacts = Array.isArray(result.artifacts) ? result.artifacts : []
      const gateCanDecide = gate => ['human', 'review'].includes(gate?.type) && ['pending', 'awaitingHuman'].includes(gate.status)
      const blocks = [
        h('div', { className: 'jw-node-head' },
          h('div', { className: 'jw-node-title' }, h('span', { className: 'jw-role-mark' }, roleLabels.get(node?.roleId) || node?.roleId || 'Worker'), h('h3', null, node?.title || '未命名节点')),
          h(StatusTag, { value: node?.status })),
      ]
      if (node?.description) blocks.push(h('p', { className: 'jw-copy' }, node.description))
      blocks.push(h('div', { className: 'jw-node-meta' },
        h('span', null, `尝试 ${node?.attempt ?? 0}`),
        dependencies.length ? h('span', null, `依赖：${dependencies.map(id => nodeTitles.get(id) || id).join('、')}`) : h('span', null, '无前置依赖')))
      if (node?.outputContract) blocks.push(h('details', { className: 'jw-details' }, h('summary', null, '输出约定'), h('pre', { className: 'jw-pre' }, node.outputContract)))
      if (progress.length) blocks.push(h('div', { className: 'jw-subsection' },
        h('h4', null, `进展 · ${progress.length}`),
        h('ol', { className: 'jw-progress-list' }, progress.map((item, itemIndex) => h('li', { key: `${node.id}-progress-${itemIndex}` },
          h('span', { className: 'jw-timestamp' }, item?.at || '时间未记录'),
          h('strong', null, item?.phase || '进展'), h('p', null, item?.summary || ''))))))
      if (gates.length) {
        const gateRows = gates.map(gate => {
          const children = [h('div', { className: 'jw-gate-head' },
            h('span', null, gate?.config?.name || gate?.id || gate?.type || '门禁'),
            h('span', { className: 'jw-muted' }, gate?.type || '类型未知'), h(StatusTag, { value: gate?.status }))]
          const rejecting = rejectTarget?.kind === 'gate' && rejectTarget.nodeId === node.id && rejectTarget.gateId === gate?.id
          if (gate?.evidence) children.push(h('p', { className: 'jw-copy' }, gate.evidence))
          if (gateCanDecide(gate)) children.push(h('div', { className: 'jw-actions' },
            h('button', { type: 'button', className: 'jw-button jw-button-primary', disabled: !sourceReady || !!busy, onClick: () => onGate(node, gate, 'approve') }, '批准门禁'),
            h('button', { type: 'button', className: 'jw-button jw-button-quiet', disabled: !sourceReady || !!busy, onClick: () => onReject({ kind: 'gate', planId: node.planId, nodeId: node.id, gateId: gate.id }) }, '拒绝门禁')))
          if (rejecting) children.push(h('div', { className: 'jw-reason' },
            h('label', null, '拒绝原因（可选）', h('textarea', { rows: 2, value: reason, disabled: !!busy, onChange: event => { if (!busy) setReason(event.target.value) } })),
            h('button', { type: 'button', className: 'jw-button jw-button-danger', disabled: !sourceReady || !!busy, onClick: () => onGate(node, gate, 'reject', reason) }, '确认拒绝')))
          return h('li', { className: 'jw-gate', key: gate?.id }, ...children)
        })
        blocks.push(h('div', { className: 'jw-subsection' },
          h('h4', null, '门禁'), h('ul', { className: 'jw-gate-list' }, ...gateRows)))
      }
      if (result.summary) blocks.push(h('div', { className: 'jw-subsection jw-result' }, h('h4', null, '交付结果'), h('p', { className: 'jw-copy' }, result.summary)))
      if (checks.length) blocks.push(h('div', { className: 'jw-subsection' },
        h('h4', null, '验收检查'),
        h('ul', { className: 'jw-check-list' }, checks.map((check, checkIndex) => h('li', { key: `${node.id}-check-${checkIndex}` },
          h(StatusTag, { value: check?.status }), h('strong', null, check?.name || '未命名检查'),
          check?.summary && h('p', null, check.summary),
          check?.output && h('details', null, h('summary', null, '检查输出'), h('pre', { className: 'jw-pre' }, check.output)))))))
      if (artifacts.length) blocks.push(h('div', { className: 'jw-subsection' },
        h('h4', null, `产物 · ${artifacts.length}`),
        h('ul', { className: 'jw-artifact-list' }, artifacts.map((artifact, artifactIndex) => h('li', { key: artifact?.id || `${node.id}-artifact-${artifactIndex}` },
          h('span', { className: 'jw-artifact-kind' }, artifact?.kind || '产物'),
          h('strong', null, artifact?.title || artifact?.path || artifact?.commit || '未命名产物'),
          artifact?.description && h('p', null, artifact.description),
          safeArtifactUrl(artifact?.url) && h('a', { className: 'jw-artifact-link', href: safeArtifactUrl(artifact.url), target: '_blank', rel: 'noreferrer' }, '打开链接'))))))
      if (Array.isArray(result.changedFiles) && result.changedFiles.length) blocks.push(h('div', { className: 'jw-subsection' },
        h('h4', null, `改动文件 · ${result.changedFiles.length}`),
        h('ul', { className: 'jw-plain-list' }, result.changedFiles.map((file, fileIndex) => h('li', { key: `${node.id}-file-${fileIndex}` }, h('code', null, file))))))
      if (Array.isArray(result.openIssues) && result.openIssues.length) blocks.push(h('div', { className: 'jw-subsection jw-issues' },
        h('h4', null, `待处理 · ${result.openIssues.length}`),
        h('ul', { className: 'jw-plain-list' }, result.openIssues.map((item, issueIndex) => h('li', { key: `${node.id}-issue-${issueIndex}` }, item)))))
      if (node?.status === 'blocked') blocks.push(h('div', { className: 'jw-recovery' },
        h('label', { className: 'jw-check' }, h('input', { type: 'checkbox', checked: safeNode === node.id, disabled: !!busy, onChange: event => { if (!busy) setSafeNode(event.target.checked ? node.id : '') } }), '我已确认原协作者已停止'),
        h('p', { className: 'jw-muted' }, '恢复前请先核实协作者已停止。'),
        h('div', { className: 'jw-actions' },
          h('button', { type: 'button', className: 'jw-button jw-button-primary', disabled: !sourceReady || !!busy || safeNode !== node.id, onClick: () => onRecover(node, 'retry') }, '重试节点'),
          h('button', { type: 'button', className: 'jw-button jw-button-danger', disabled: !sourceReady || !!busy || safeNode !== node.id, onClick: () => onRecover(node, 'abandon') }, '放弃节点'))))
      return h('article', { id: `jw-node-${node?.id || index}`, tabIndex: -1, className: `jw-route-node jw-node-${node?.status || 'unknown'}`, 'data-node-id': node?.id || '' },
        h('span', { className: 'jw-route-pin', 'aria-hidden': true }, String(index + 1).padStart(2, '0')),
        h('div', { className: 'jw-route-content' }, ...blocks))
    }

    function PlanBoard({ snapshot, sourceReady, busy, actions, openSession, sourceSessionId }) {
      const plans = Array.isArray(snapshot?.plans) ? snapshot.plans : []
      const requests = Array.isArray(snapshot?.planningRequests) ? snapshot.planningRequests : []
      const [selectedId, setSelectedId] = useState('')
      const [goal, setGoal] = useState('')
      const [notice, setNotice] = useState('')
      const [rejectTarget, setRejectTarget] = useState(null)
      const [reason, setReason] = useState('')
      const [safeNode, setSafeNode] = useState('')
      const [sessionErrors, setSessionErrors] = useState({})
      const [search, setSearch] = useState('')
      const [categoryFilter, setCategoryFilter] = useState('open')
      const [planStatusFilter, setPlanStatusFilter] = useState('all')
      const [requestStatusFilter, setRequestStatusFilter] = useState('all')
      const [visiblePlanCount, setVisiblePlanCount] = useState(8)
      const [visibleRequestCount, setVisibleRequestCount] = useState(8)
      const [visibleNodeCount, setVisibleNodeCount] = useState(8)
      const [focusedRequestId, setFocusedRequestId] = useState('')
      const [focusTargetId, setFocusTargetId] = useState('')
      const [eventOpen, setEventOpen] = useState(false)
      const [eventState, setEventState] = useState({ context: '', events: [], nextCursor: 0, latestSeq: 0, hasMore: false, loaded: false, loading: false, error: '' })
      const canOpenSession = typeof openSession === 'function'
      const query = search.trim().toLocaleLowerCase()
      const matchesSearch = values => !query || values.filter(Boolean).some(value => text(value).toLocaleLowerCase().includes(query))
      const plansById = new Map(plans.filter(plan => plan?.id).map(plan => [plan.id, plan]))
      const requestsByPlan = new Map()
      for (const request of requests) {
        if (request?.planId && plansById.has(request.planId)) {
          if (!requestsByPlan.has(request.planId)) requestsByPlan.set(request.planId, [])
          requestsByPlan.get(request.planId).push(request)
        }
      }
      const linkedRequests = new Set([...requestsByPlan.values()].flat())
      const filteredPlans = plans.filter(plan => {
        const category = categoryForPlan(plan)
        const linked = requestsByPlan.get(plan?.id) || []
        return categoryIncludes(categoryFilter, category)
          && (planStatusFilter === 'all' || plan?.status === planStatusFilter)
          && matchesSearch([plan?.title, plan?.goal, plan?.repoPath, plan?.id, plan?.status,
            ...linked.flatMap(request => [request?.requestId, request?.taskId, request?.goal, request?.title])])
      }).sort((left, right) => {
        const leftRequests = requestsByPlan.get(left?.id) || []
        const rightRequests = requestsByPlan.get(right?.id) || []
        return sortEntities(
          { category: categoryForPlan(left), urgency: urgencyForPlan(left), sequence: recentEvent(left, ...leftRequests)?.seq || 0, id: stableEntityId(left) },
          { category: categoryForPlan(right), urgency: urgencyForPlan(right), sequence: recentEvent(right, ...rightRequests)?.seq || 0, id: stableEntityId(right) },
        )
      })
      const standaloneRequests = requests.filter(request => !linkedRequests.has(request))
      const filteredRequests = standaloneRequests.filter(request => categoryIncludes(categoryFilter, categoryForRequest(request))
        && (requestStatusFilter === 'all' || request?.status === requestStatusFilter)
        && matchesSearch([request?.goal, request?.title, request?.requestId, request?.taskId, request?.planId, request?.status]))
        .sort((left, right) => sortEntities(
          { category: categoryForRequest(left), urgency: urgencyForRequest(left), sequence: eventSequence(left), id: stableEntityId(left) },
          { category: categoryForRequest(right), urgency: urgencyForRequest(right), sequence: eventSequence(right), id: stableEntityId(right) },
        ))
      const selected = filteredPlans.find(plan => plan?.id === selectedId) || filteredPlans[0]
      const nodes = orderedNodes(selected?.nodes)
      const visibleNodes = nodes.slice(0, visibleNodeCount)
      const workflowSnapshot = selected ? workflowSnapshotForPlan(selected, []) : null
      const roleLabels = new Map((workflowSnapshot?.roles || []).map(role => [role.id, role.name || role.id]))
      const nodeTitles = new Map((Array.isArray(selected?.nodes) ? selected.nodes : []).map(node => [node?.id, node?.title]))
      const planRejecting = rejectTarget?.kind === 'plan' && rejectTarget.planId === selected?.id
      const eventContext = JSON.stringify([sourceSessionId || '', selected?.id || ''])
      const eventContextRef = useRef(eventContext)
      const eventRequestRef = useRef(0)
      if (eventContextRef.current !== eventContext) {
        eventContextRef.current = eventContext
        eventRequestRef.current++
      }
      const eventPage = eventState.context === eventContext ? eventState : {
        context: eventContext, events: [], nextCursor: 0, latestSeq: 0, hasMore: false, loaded: false, loading: false, error: '',
      }

      useEffect(() => {
        if (!focusTargetId || typeof document === 'undefined') return
        const target = document.getElementById(focusTargetId)
        target?.scrollIntoView?.({ block: 'center' })
        target?.focus?.()
      }, [focusTargetId, selected?.id])

      function openRoleSession(session, sessionId) {
        const key = session?.roleId || session?.id || sessionId
        if (!canOpenSession || typeof sessionId !== 'string' || !sessionId.trim() || busy) return
        try {
          openSession(sessionId)
          setSessionErrors(previous => { const next = { ...previous }; delete next[key]; return next })
        } catch (error) {
          setSessionErrors(previous => ({ ...previous, [key]: errorMessage(error) }))
        }
      }

      function locatePlan(planId, nodeId = '') {
        setSearch('')
        setCategoryFilter('all')
        setPlanStatusFilter('all')
        setRequestStatusFilter('all')
        setSelectedId(planId)
        setVisibleNodeCount(8)
        setFocusedRequestId('')
        setFocusTargetId(nodeId ? `jw-node-${nodeId}` : 'jw-plan-detail')
      }
      function locateRequest(requestId) {
        const request = requests.find(item => item?.requestId === requestId)
        if (request?.planId && plansById.has(request.planId)) {
          locatePlan(request.planId)
          return
        }
        setSearch('')
        setCategoryFilter('all')
        setRequestStatusFilter('all')
        setFocusedRequestId(requestId)
        const index = standaloneRequests.findIndex(item => item?.requestId === requestId)
        if (index >= 0) setVisibleRequestCount(count => Math.max(count, index + 1))
        setFocusTargetId(`jw-request-${requestId}`)
      }
      async function loadEvents(reset = false) {
        if (!sourceReady || !selected?.id || typeof actions.events !== 'function' || eventPage.loading) return
        if (!reset && eventPage.loaded && !eventPage.hasMore && !eventPage.error) return
        const requestContext = eventContext
        const requestToken = ++eventRequestRef.current
        const after = reset || eventPage.context !== requestContext ? 0 : eventPage.nextCursor
        const emptyPage = { context: requestContext, events: [], nextCursor: 0, latestSeq: 0, hasMore: false, loaded: false, loading: false, error: '' }
        setEventState(previous => ({ ...(previous.context === requestContext ? previous : emptyPage), context: requestContext, loading: true, error: '' }))
        try {
          const page = await actions.events({ planId: selected.id, after, limit: 50 })
          if (eventRequestRef.current !== requestToken || eventContextRef.current !== requestContext) return
          setEventState(previous => {
            const current = previous.context === requestContext ? previous : emptyPage
            const events = Array.isArray(page?.events) ? page.events : []
            return {
              context: requestContext,
              events: reset ? events : [...current.events, ...events],
              nextCursor: Number.isSafeInteger(page?.nextCursor) ? page.nextCursor : after,
              latestSeq: Number.isSafeInteger(page?.latestSeq) ? page.latestSeq : current.latestSeq,
              hasMore: page?.hasMore === true,
              loaded: true,
              loading: false,
              error: '',
            }
          })
        } catch (error) {
          if (eventRequestRef.current !== requestToken || eventContextRef.current !== requestContext) return
          setEventState(previous => ({ ...(previous.context === requestContext ? previous : emptyPage), context: requestContext, loaded: true, loading: false, error: errorMessage(error) }))
        }
      }
      function toggleEvents() {
        if (!eventOpen && !eventPage.loaded) loadEvents(true)
        setEventOpen(!eventOpen)
      }

      async function submitGoal(event) {
        event.preventDefault()
        if (!sourceReady || !!busy || !goal.trim()) return
        try {
          setNotice('')
          await actions.planning({ requestId: makeId(), goal: goal.trim() })
          setGoal('')
          setNotice('规划请求已提交；Router 的处理状态会出现在请求列表中。')
        } catch (error) { setNotice(`提交失败：${errorMessage(error)}`) }
      }
      function startReject(target) { setRejectTarget(target); setReason('') }
      function approvePlan(plan, phase) {
        actions.plan(plan.id, 'approve', '', phase).catch(error => setNotice(`审批失败：${errorMessage(error)}`))
      }
      function decideGate(node, gate, decision, gateReason = '') {
        actions.gate(node.planId, node.id, gate.id, decision, gateReason).then(() => { setRejectTarget(null); setReason('') })
          .catch(error => setNotice(`门禁操作失败：${errorMessage(error)}`))
      }
      function confirmPlanReject() {
        actions.plan(selected.id, 'reject', reason, rejectTarget?.phase ?? 'initial').then(() => { setRejectTarget(null); setReason('') })
          .catch(error => setNotice(`拒绝计划失败：${errorMessage(error)}`))
      }

      const inboxItems = []
      for (const plan of plans) {
        const linked = requestsByPlan.get(plan?.id) || []
        const lastEvent = recentEvent(plan, ...linked)
        const base = { seq: lastEvent?.seq || 0, lastEvent }
        if (plan?.status === 'awaitingApproval') inboxItems.push({ ...base, urgency: 1, entityId: `plan:${plan.id}`, kind: 'initial-approval', label: '初审', title: plan.title || plan.id, status: plan.status, detail: '定位计划详情后使用原有 owner 审批按钮。', activate: () => locatePlan(plan.id) })
        if (plan?.status === 'awaitingFinalApproval') inboxItems.push({ ...base, urgency: 1, entityId: `plan:${plan.id}`, kind: 'final-approval', label: '最终审批', title: plan.title || plan.id, status: plan.status, detail: '定位最终交付并使用原有 owner 审批按钮。', activate: () => locatePlan(plan.id) })
        if (plan?.status === 'blocked') inboxItems.push({ ...base, urgency: 0, entityId: `plan:${plan.id}`, kind: 'blocked-plan', label: '受阻计划', title: plan.title || plan.id, status: plan.status, detail: '定位计划并查看受阻节点。', activate: () => locatePlan(plan.id) })
        for (const node of Array.isArray(plan?.nodes) ? plan.nodes : []) {
          if (node?.status === 'blocked') inboxItems.push({ ...base, urgency: 0, entityId: `plan:${plan.id}`, kind: 'blocked-node', label: '受阻节点', title: `${plan.title || plan.id} · ${node.title || node.id}`, status: node.status, detail: '定位后按现有停止确认与恢复守卫处理。', activate: () => locatePlan(plan.id, node.id) })
          for (const gate of Array.isArray(node?.gates) ? node.gates : []) {
            if (['human', 'review'].includes(gate?.type) && ['pending', 'awaitingHuman'].includes(gate.status)) {
              inboxItems.push({ ...base, urgency: 2, entityId: `plan:${plan.id}`, kind: `${gate.type}-gate`, label: gate.type === 'review' ? '评审门禁' : '人工门禁', title: `${plan.title || plan.id} · ${node.title || node.id} · ${gate?.config?.name || gate.id}`, status: gate.status, detail: '定位门禁后使用原有 owner 决策与拒绝确认。', activate: () => locatePlan(plan.id, node.id) })
            }
          }
        }
      }
      for (const request of standaloneRequests) {
        if (ATTENTION_REQUEST_STATUSES.has(request?.status)) {
          const isSubmission = request.status === 'awaitingSubmission'
          inboxItems.push({
            seq: eventSequence(request), lastEvent: request?.lastEvent, urgency: isSubmission ? 3 : 0,
            entityId: `request:${stableEntityId(request)}`, kind: isSubmission ? 'router-submission' : 'router-error',
            label: isSubmission ? '待补交计划' : 'Router 异常', title: request.goal || request.requestId,
            status: request.status, detail: isSubmission ? 'Router 已完成规划，待补交计划。' : '定位请求并核对 Router 回执与恢复状态。',
            activate: () => locateRequest(request.requestId),
          })
        }
      }
      inboxItems.sort((left, right) => left.urgency - right.urgency || right.seq - left.seq || left.entityId.localeCompare(right.entityId) || left.kind.localeCompare(right.kind))
      const pendingEntityIds = new Set(inboxItems.map(item => item.entityId).filter(Boolean))
      const ownerTodoIds = new Set([
        ...plans.filter(plan => categoryForPlan(plan) !== 'history').map(plan => `plan:${stableEntityId(plan)}`),
        ...standaloneRequests.filter(request => categoryForRequest(request) !== 'history').map(request => `request:${stableEntityId(request)}`),
      ])
      const pendingGateCount = inboxItems.filter(item => item.kind === 'human-gate' || item.kind === 'review-gate').length
      const inbox = h(Panel, { title: '待我处理', note: `${pendingEntityIds.size} 项去重事项 · ${pendingGateCount} 个待人工/评审门禁`, className: 'jw-inbox-panel' }, inboxItems.length
        ? h('ul', { className: 'jw-inbox-list' }, ...inboxItems.map((item, index) => h('li', { key: `${item.kind}-${item.title}-${index}` },
          h('button', { type: 'button', className: 'jw-inbox-item', disabled: !!busy, onClick: item.activate, 'aria-label': `${item.label}：${item.title}，定位到现有操作` },
            h('span', { className: 'jw-inbox-kind' }, item.label),
            h('span', { className: 'jw-inbox-copy' }, h('strong', null, item.title), h('span', { className: 'jw-muted' }, item.detail)),
            h(StatusTag, { value: item.status }), h('span', { className: 'jw-inbox-action' }, '定位')))))
        : h(EmptyState, { title: '当前没有待处理事项', detail: '审批、人工门禁、受阻任务和 Router 异常会集中显示在这里。' }))

      const planStatusOptions = ['draft', 'awaitingApproval', 'awaitingFinalApproval', 'active', 'blocked', 'completed', 'cancelled']
      const requestStatusOptions = ['requested', 'planning', 'awaitingSubmission', 'submitted', 'blocked']
      const filters = h('section', { className: 'jw-workbench-controls', 'aria-label': '计划与 Router 历史筛选' },
        h('label', { htmlFor: 'jw-history-search' }, '搜索计划与 Router 历史',
          h('input', { id: 'jw-history-search', type: 'search', value: search, disabled: !!busy, onChange: event => setSearch(event.target.value), placeholder: '名称、目标、计划或请求编号' })),
        h('label', { htmlFor: 'jw-category-filter' }, '事项分类',
          h('select', { id: 'jw-category-filter', value: categoryFilter, disabled: !!busy, onChange: event => { setCategoryFilter(event.target.value); setVisiblePlanCount(8); setVisibleRequestCount(8) } },
            h('option', { value: 'open' }, '待我处理 + 进行中'),
            h('option', { value: 'attention' }, '待我处理'),
            h('option', { value: 'inProgress' }, '进行中'),
            h('option', { value: 'history' }, '历史'),
            h('option', { value: 'all' }, '全部事项'))),
        h('div', { className: 'jw-filter-grid' },
          h('label', { htmlFor: 'jw-plan-status-filter' }, '计划状态',
            h('select', { id: 'jw-plan-status-filter', value: planStatusFilter, disabled: !!busy, onChange: event => setPlanStatusFilter(event.target.value) },
              h('option', { value: 'all' }, '全部状态'), ...planStatusOptions.map(status => h('option', { value: status, key: status }, statusLabel(status))))),
          h('label', { htmlFor: 'jw-request-status-filter' }, 'Router 请求状态',
            h('select', { id: 'jw-request-status-filter', value: requestStatusFilter, disabled: !!busy, onChange: event => setRequestStatusFilter(event.target.value) },
              h('option', { value: 'all' }, '全部状态'), ...requestStatusOptions.map(status => h('option', { value: status, key: status }, statusLabel(status))))),
        ),
      )

      const visiblePlans = filteredPlans.slice(0, visiblePlanCount)
      const planItems = visiblePlans.map(plan => {
        const linked = requestsByPlan.get(plan?.id) || []
        const lastEvent = recentEvent(plan, ...linked)
        const lastEventText = lastEvent ? `最近本地事件 · ${lastEvent.seq} · ${lastEvent.type}${lastEvent.status ? ` · ${statusLabel(lastEvent.status)}` : ''}` : '暂无本地事件'
        const choiceChildren = [
          h('span', { className: 'jw-plan-choice-title' }, plan?.title || '未命名计划'),
          h(StatusTag, { value: plan?.status }),
          h('span', { className: 'jw-plan-repo' }, plan?.repoPath || '仓库路径未记录'),
          h('span', { className: 'jw-plan-event' }, lastEventText),
        ]
        if (linked.length) choiceChildren.push(h('span', { className: 'jw-plan-requests' }, `合并请求 · ${linked.map(request => request.requestId).filter(Boolean).join('、')}`))
        const choice = h('button', {
          type: 'button', className: `jw-plan-choice${selected?.id === plan?.id ? ' is-selected' : ''}`,
          'aria-pressed': selected?.id === plan?.id, disabled: !!busy,
          onClick: () => { setSelectedId(plan?.id || ''); setVisibleNodeCount(8); setFocusedRequestId('') },
        }, ...choiceChildren)
        return h('li', { key: plan?.id }, choice)
      })
      const planList = filteredPlans.length
        ? h(React.Fragment, null,
          h('ul', { className: 'jw-plan-list' }, ...planItems),
          filteredPlans.length > visiblePlans.length && h('button', { type: 'button', className: 'jw-button jw-button-quiet jw-list-more', disabled: !!busy, onClick: () => setVisiblePlanCount(count => count + 8) }, `继续显示计划 · ${visiblePlans.length}/${filteredPlans.length}`))
        : h(EmptyState, { title: plans.length ? '没有符合条件的计划' : '还没有计划', detail: plans.length ? '调整分类、搜索词或计划状态。' : '提交一个目标后，Router 会整理任务与依赖。' })

      const visibleRequests = filteredRequests.slice(0, visibleRequestCount)
      const requestItems = visibleRequests.map((request, index) => {
        const title = h('div', { className: 'jw-request-title' },
          h('strong', null, request?.goal || request?.title || '规划请求'), h(StatusTag, { value: request?.status }))
        const ids = [request?.taskId && `任务 ${request.taskId}`, request?.planId && `计划 ${request.planId}`, request?.requestId && `请求 ${request.requestId}`].filter(Boolean)
        const lastEvent = request?.lastEvent
        const lastEventText = lastEvent ? `最近本地事件 · ${lastEvent.seq} · ${lastEvent.type}${lastEvent.status ? ` · ${statusLabel(lastEvent.status)}` : ''}` : '暂无本地事件'
        const meta = h('p', { className: 'jw-muted' }, ids.join(' · ') || '等待 Router 回执')
        return h('li', { id: `jw-request-${request?.requestId || index}`, tabIndex: -1, className: focusedRequestId === request?.requestId ? 'is-focused' : '', key: request?.requestId || `${request?.taskId || 'request'}-${index}` },
          title, meta, h('p', { className: 'jw-plan-event' }, lastEventText),
          h('button', { type: 'button', className: 'jw-button jw-button-quiet jw-request-locate', disabled: !!busy, onClick: () => locateRequest(request.requestId) }, '定位请求'))
      })
      const requestList = filteredRequests.length
        ? h(React.Fragment, null,
          h('ol', { className: 'jw-request-list' }, ...requestItems),
          filteredRequests.length > visibleRequests.length && h('button', { type: 'button', className: 'jw-button jw-button-quiet jw-list-more', disabled: !!busy, onClick: () => setVisibleRequestCount(count => count + 8) }, `继续显示请求 · ${visibleRequests.length}/${filteredRequests.length}`))
        : h(EmptyState, { title: requests.length ? '没有符合条件的未合并请求' : '暂无规划请求', detail: requests.length ? '已提交到计划的请求会显示在对应计划卡片中。' : '提交目标后，未提交的 Router 回执会保留在这里。' })
      const overview = h('div', { className: 'jw-overview-grid' },
        h(Panel, { title: '计划与进度', note: `${filteredPlans.length} 项去重后 · 显示 ${visiblePlans.length}` }, planList),
        h(Panel, { title: '待提交 Router 请求', note: `${filteredRequests.length} 项 · 显示 ${visibleRequests.length}` }, requestList))
      const requestForm = h('form', { className: 'jw-request-form', onSubmit: submitGoal },
        h('label', { htmlFor: 'jw-goal' }, '提交目标，让 Router 规划'),
        h('div', { className: 'jw-request-row' },
          h('textarea', { id: 'jw-goal', rows: 2, value: goal, disabled: !!busy, onChange: event => { if (!busy) setGoal(event.target.value) }, placeholder: '例如：为桌面端补齐离线导入，并附上可复现的验收记录。' }),
          h('button', { className: 'jw-button jw-button-primary', type: 'submit', disabled: !sourceReady || !!busy || !goal.trim() }, busy === 'planning' ? '提交中…' : '请求规划')),
        notice && h('p', { className: 'jw-inline-status', role: 'status' }, notice))

      let detail = h(EmptyState, { title: '选择计划开始查看路线', detail: '每个节点会显示依赖、进展、交付产物与门禁回执。' })
      if (selected) {
        const detailChildren = [
          h('div', { className: 'jw-plan-title-row' },
            h('div', null, h('p', { className: 'jw-kicker' }, '计划详情'), h('h2', null, selected.title || '未命名计划')),
            h(StatusTag, { value: selected.status })),
          h('p', { className: 'jw-plan-goal' }, selected.goal || '目标未记录'),
          h('div', { className: 'jw-plan-meta' }, h('span', null, selected.repoPath || '仓库路径未记录'), h('span', null, `版本 ${selected.version ?? '—'}`)),
          workflowSnapshot?.legacy
            ? h('p', { className: 'jw-workflow-stamp jw-muted' }, '旧计划没有工作流快照，按兼容模式显示。')
            : h('p', { className: 'jw-workflow-stamp jw-muted' }, `冻结工作流 · ${workflowSnapshot?.label || workflowSnapshot?.workflowPresetId} v${workflowSnapshot?.workflowVersion ?? '—'}`),
        ]
        if (['awaitingApproval', 'awaitingFinalApproval'].includes(selected.status)) {
          const finalApproval = selected.status === 'awaitingFinalApproval'
          detailChildren.push(h('div', { className: 'jw-actions jw-plan-actions' },
            h('button', { type: 'button', className: 'jw-button jw-button-primary', disabled: !sourceReady || !!busy, onClick: () => approvePlan(selected, finalApproval ? 'final' : 'initial') }, finalApproval ? '批准最终交付' : '批准计划'),
            h('button', { type: 'button', className: 'jw-button jw-button-quiet', disabled: !sourceReady || !!busy, onClick: () => startReject({ kind: 'plan', planId: selected.id, phase: finalApproval ? 'final' : 'initial' }) }, finalApproval ? '拒绝最终交付' : '拒绝计划')))
        }
        if (planRejecting) detailChildren.push(h('div', { className: 'jw-reason' },
          h('label', null, '拒绝原因（可选）', h('textarea', { rows: 2, value: reason, disabled: !!busy, onChange: event => { if (!busy) setReason(event.target.value) } })),
          h('button', { type: 'button', className: 'jw-button jw-button-danger', disabled: !sourceReady || !!busy, onClick: confirmPlanReject }, rejectTarget?.phase === 'final' ? '确认拒绝最终交付' : '确认拒绝')))
        const routePanel = nodes.length
          ? h(Panel, { title: '依赖路线', note: `按依赖顺序排列 · 显示 ${visibleNodes.length}/${nodes.length}`, className: 'jw-route-panel' },
            h('div', { className: 'jw-route' }, ...visibleNodes.map((node, index) => h(RouteNode, {
              key: node?.id || index, node: { ...node, planId: selected.id }, index, nodeTitles, roleLabels,
              sourceReady, busy, rejectTarget, reason, setReason, safeNode, setSafeNode,
              onReject: startReject,
              onGate: (targetNode, gate, decision, gateReason = '') => decideGate({ ...targetNode, planId: selected.id }, gate, decision, gateReason),
              onRecover: (targetNode, action) => actions.recover(selected.id, targetNode.id, action)
                .then(() => setSafeNode('')).catch(error => setNotice(`节点恢复失败：${errorMessage(error)}`)),
            }))),
            nodes.length > visibleNodes.length && h('button', { type: 'button', className: 'jw-button jw-button-quiet jw-list-more', disabled: !!busy, onClick: () => setVisibleNodeCount(count => count + 8) }, `继续显示节点 · ${visibleNodes.length}/${nodes.length}`))
          : h(Panel, { title: '依赖路线' }, h(EmptyState, { title: '计划还没有节点', detail: '等待 Router 提交包含依赖与验收标准的计划。' }))
        detailChildren.push(routePanel)
        detailChildren.push(h('section', { className: 'jw-event-section' },
          h('button', { type: 'button', className: 'jw-button jw-button-quiet', disabled: !sourceReady || !!busy || eventPage.loading, 'aria-expanded': eventOpen, onClick: toggleEvents },
            eventPage.loading ? '读取中…' : eventOpen ? '收起本地事件' : eventPage.loaded ? '展开本地事件' : '读取本地事件'),
          eventOpen && h(Panel, { title: '本地事件', note: '仅当前来源与所选计划的白名单摘要；全局水位不等于待办数。', className: 'jw-event-panel' },
            eventPage.error && h('div', { className: 'jw-notice jw-notice-error', role: 'alert' },
              h('span', null, `事件读取失败：${eventPage.error}`),
              h('button', { type: 'button', className: 'jw-button jw-button-quiet', disabled: !!busy || eventPage.loading, onClick: () => loadEvents(false) }, '重试事件读取')),
            eventPage.events.length
              ? h('ol', { className: 'jw-event-list' }, ...eventPage.events.map((event, index) => h('li', { key: `${event?.seq ?? index}-${event?.type || 'event'}` },
                h('strong', null, `#${event?.seq ?? '—'} · ${event?.type || '事件类型未记录'}`),
                h('span', null, event?.at || '时间未记录'),
                event?.status && h(StatusTag, { value: event.status }),
                event?.decision && h('span', { className: 'jw-event-meta' }, `审批：${event.decision}`),
                event?.nodeId && h('span', { className: 'jw-event-meta' }, `节点 ${event.nodeId}`),
                event?.requestId && h('span', { className: 'jw-event-meta' }, `请求 ${event.requestId}`))))
              : eventPage.loading
                ? h('p', { className: 'jw-muted', role: 'status' }, '正在读取本地事件…')
                : !eventPage.error && h(EmptyState, { title: eventPage.hasMore ? '这一页没有关联事件' : '暂无可显示的本地事件', detail: eventPage.hasMore ? `扫描游标已到 ${eventPage.nextCursor}，可以继续检查后续事件。` : '当前计划没有可显示的白名单事件。' }),
            h('div', { className: 'jw-event-pagination' },
              h('span', { className: 'jw-muted' }, `经纬全局读取水位 ${eventPage.latestSeq} · 已检查到 ${eventPage.nextCursor}`),
              eventPage.hasMore && h('button', { type: 'button', className: 'jw-button jw-button-quiet', disabled: !!busy || eventPage.loading, onClick: () => loadEvents(false) }, '继续读取事件')))))
        if (Array.isArray(snapshot?.roleSessions) && snapshot.roleSessions.length) {
          const sessions = snapshot.roleSessions.map((session, index) => {
            const sessionId = typeof session?.sessionId === 'string' && session.sessionId.trim() ? session.sessionId : ''
            const children = [h('strong', null, session?.name || session?.roleId || session?.id || `会话 ${index + 1}`)]
            if (sessionId) children.push(h('code', null, sessionId))
            if (session?.status) children.push(h(StatusTag, { value: session.status }))
            if (sessionId) children.push(h('button', {
              type: 'button', className: 'jw-button jw-button-quiet', disabled: !canOpenSession || !!busy,
              onClick: () => openRoleSession(session, sessionId),
            }, '打开会话'))
            if (sessionErrors[session?.roleId || session?.id || sessionId]) children.push(h('span', { className: 'jw-session-error', role: 'alert' }, `打开会话失败：${sessionErrors[session?.roleId || session?.id || sessionId]}`))
            return h('li', { key: session?.roleId || session?.id || index }, ...children)
          })
          detailChildren.push(h(Panel, {
            title: '角色会话',
            note: canOpenSession ? '点击打开快照中记录的角色会话。' : '当前宿主未提供会话跳转能力，角色会话仅显示快照。',
            className: 'jw-sessions',
          }, h('ul', { className: 'jw-session-list' }, ...sessions)))
        }
        detail = h('div', { id: 'jw-plan-detail', tabIndex: -1, className: 'jw-plan-detail' }, ...detailChildren)
      }

      const head = h('header', { className: 'jw-page-head' },
        h('div', null, h('p', { className: 'jw-kicker' }, '经纬图'), h('h1', null, '让协作沿路线前进'),
          h('p', { className: 'jw-lead' }, '查看计划依赖、交付进度与需要人工判断的门禁。')),
        h('div', { className: 'jw-sequence', 'aria-label': `经纬全局事件序号 ${snapshot?.lastSeq ?? 0}，同砚全局任务事件源游标 ${snapshot?.taskEventCursor ?? 0}；二者都不是当前待办数` },
          h('span', null, `经纬全局序号 ${snapshot?.lastSeq ?? 0}`), h('span', null, `任务源游标 ${snapshot?.taskEventCursor ?? 0}`),
          h('span', null, `当前来源待办 ${ownerTodoIds.size} 项`)))
      const pageChildren = [head]
      if (!sourceReady) pageChildren.push(h('p', { className: 'jw-notice', role: 'note' }, '当前没有来源会话，规划与审批操作已停用。请从会话页面打开经纬图。'))
      if (snapshot?.lastError) pageChildren.push(h('p', { className: 'jw-notice jw-notice-error', role: 'status' }, `最近记录：${text(snapshot.lastError)}`))
      pageChildren.push(requestForm, inbox, filters, overview, detail)
      return h('div', { className: 'jw-page' }, ...pageChildren)
    }

    function ConversationView({ api, sessionId, current, initialSnapshot = null, openSession }) {
      const sourceId = sourceSessionId(sessionId, current)
      const [tab, setTab] = useState('map')
      const [snapshotState, setSnapshotState] = useState(() => ({ sourceId, value: initialSnapshot }))
      const [statusState, setStatusState] = useState(() => ({ sourceId, loading: !initialSnapshot, error: '' }))
      const [busyState, setBusyState] = useState({})
      const [refreshId, setRefreshId] = useState(0)
      const mutationSequenceRef = useRef(0)
      const sourceEpochRef = useRef({ sourceId, value: 0 })
      const initialSeedRef = useRef({ sourceId, snapshot: initialSnapshot })
      const initialEffectStartedRef = useRef(false)
      if (sourceEpochRef.current.sourceId !== sourceId) {
        sourceEpochRef.current = { sourceId, value: sourceEpochRef.current.value + 1 }
      }
      const sourceEpoch = sourceEpochRef.current.value
      const snapshot = snapshotState.sourceId === sourceId ? snapshotState.value : null
      const loading = statusState.sourceId === sourceId ? statusState.loading : !snapshot
      const error = statusState.sourceId === sourceId ? statusState.error : ''
      const busy = busyState[sourceId]?.value || ''
      const isCurrentSource = () => sourceEpochRef.current.sourceId === sourceId && sourceEpochRef.current.value === sourceEpoch

      async function refresh(quiet = false) {
        if (!quiet) setStatusState({ sourceId, loading: true, error: '' })
        try {
          const value = await api.snapshot(sourceId)
          if (isCurrentSource()) {
            setSnapshotState({ sourceId, value })
            setStatusState(previous => ({ sourceId, loading: quiet ? previous.sourceId === sourceId && previous.loading : false, error: '' }))
          }
          return value
        } catch (reason) {
          if (isCurrentSource()) setStatusState({ sourceId, loading: false, error: errorMessage(reason) })
          throw reason
        } finally {
          if (!quiet && isCurrentSource()) setStatusState(previous => ({ sourceId, loading: false, error: previous.sourceId === sourceId ? previous.error : '' }))
        }
      }

      useEffect(() => {
        let alive = true
        const isCurrent = () => alive && isCurrentSource()
        if (initialSnapshot && initialSnapshot !== initialSeedRef.current.snapshot) {
          initialSeedRef.current = { sourceId, snapshot: initialSnapshot }
          setSnapshotState({ sourceId, value: initialSnapshot })
          setStatusState({ sourceId, loading: false, error: '' })
          initialEffectStartedRef.current = true
          return () => { alive = false }
        }
        if (!initialEffectStartedRef.current && initialSnapshot) {
          initialSeedRef.current = { sourceId, snapshot: initialSnapshot }
          initialEffectStartedRef.current = true
          return () => { alive = false }
        }
        initialEffectStartedRef.current = true
        setStatusState({ sourceId, loading: true, error: '' })
        api.snapshot(sourceId).then(value => {
          if (isCurrent()) {
            setSnapshotState({ sourceId, value })
            setStatusState({ sourceId, loading: false, error: '' })
          }
        }).catch(reason => {
          if (isCurrent()) setStatusState({ sourceId, loading: false, error: errorMessage(reason) })
        })
        return () => { alive = false }
      }, [api, sourceId, refreshId, initialSnapshot])

      async function mutate(name, operation, refreshAfter = false) {
        const ownerEpoch = sourceEpoch
        const mutationToken = ++mutationSequenceRef.current
        setBusyState(previous => ({ ...previous, [sourceId]: { value: name, token: mutationToken } }))
        if (isCurrentSource()) setStatusState(previous => ({ sourceId, loading: previous.sourceId === sourceId ? previous.loading : false, error: '' }))
        try {
          const value = await operation()
          if (!isCurrentSource() || sourceEpochRef.current.value !== ownerEpoch) return value
          if (refreshAfter) await refresh(true)
          else setSnapshotState({ sourceId, value })
          return value
        } catch (reason) {
          if (isCurrentSource()) setStatusState({ sourceId, loading: false, error: errorMessage(reason) })
          throw reason
        } finally {
          setBusyState(previous => {
            if (previous[sourceId]?.token !== mutationToken) return previous
            const next = { ...previous }
            delete next[sourceId]
            return next
          })
        }
      }

      const actions = {
        events: payload => api.eventSummary({ sourceSessionId: sourceId, ...payload }),
        planning: payload => mutate('planning', () => api.planningRequest({ sourceSessionId: sourceId, ...payload }), true),
        plan: (planId, decision, reason, phase) => mutate(`plan:${planId}`, () => api.planDecision({ sourceSessionId: sourceId, planId, decision, decisionId: makeId(), ...(phase ? { phase } : {}), ...(reason ? { reason } : {}) })),
        gate: (planId, nodeId, gateId, decision, reason) => mutate(`gate:${gateId}`, () => api.gateDecision({ sourceSessionId: sourceId, planId, nodeId, gateId, decision, decisionId: makeId(), ...(reason ? { reason } : {}) })),
        recover: (planId, nodeId, action) => mutate(`recover:${nodeId}`, () => api.recoverNode({ sourceSessionId: sourceId, planId, nodeId, action, confirmedSafe: true })),
      }

      return h('main', { className: 'jw-shell' },
        h('nav', { className: 'jw-tabs', role: 'tablist', 'aria-label': '经纬工作区' },
          WORKSPACE_TABS.map(([id, label], index) => h('button', {
            type: 'button', role: 'tab', id: `jw-tab-${id}`, 'aria-selected': tab === id,
            'aria-controls': 'jw-workspace', tabIndex: tab === id ? 0 : -1,
            className: tab === id ? 'is-active' : '', onClick: () => setTab(id), key: id,
            onKeyDown: event => {
              let next = index
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % WORKSPACE_TABS.length
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index + WORKSPACE_TABS.length - 1) % WORKSPACE_TABS.length
              else if (event.key === 'Home') next = 0
              else if (event.key === 'End') next = WORKSPACE_TABS.length - 1
              else return
              event.preventDefault()
              setTab(WORKSPACE_TABS[next][0])
              event.currentTarget?.parentElement?.querySelectorAll?.('[role="tab"]')?.[next]?.focus?.()
            },
          }, h(WorkspaceIcon, { id }), h('span', { className: 'jw-tab-label' }, label)))),
        h('div', { id: 'jw-workspace', role: 'tabpanel', 'aria-labelledby': `jw-tab-${tab}`, className: 'jw-workspace' },
          tab === 'map' && (loading && !snapshot
            ? h('p', { className: 'jw-loading', role: 'status' }, '正在读取计划与事件…')
            : error && !snapshot
              ? h('section', { className: 'jw-load-error', role: 'alert' }, h('h1', null, '经纬暂时不可用'), h('p', null, error), h('button', { type: 'button', className: 'jw-button', onClick: () => setRefreshId(value => value + 1) }, '重试'))
              : h(React.Fragment, null,
                h('div', { className: 'jw-toolbar' }, error && h('p', { className: 'jw-notice jw-notice-error', role: 'alert' }, error),
                  h('button', { type: 'button', className: 'jw-button jw-button-quiet', disabled: loading, onClick: () => refresh().catch(() => {}) }, loading ? '刷新中…' : '刷新快照')),
                h(PlanBoard, { key: sourceId || 'no-source', snapshot: snapshot || {}, sourceReady: !!sourceId, sourceSessionId: sourceId, busy, actions, openSession }))),
          tab === 'workers' && h(SettingsView, { api, focus: 'workers' }),
          tab === 'rules' && h(SettingsView, { api, focus: 'rules' })),
      )
    }

    function SettingsView({ api, focus = 'all' }) {
      const [value, setValue] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [saved, setSaved] = useState(false)
      const [loadId, setLoadId] = useState(0)
      const [lockState, setLockState] = useState({ loading: true, error: '', snapshot: null })

      async function refreshConfigurationLock() {
        setLockState({ loading: true, error: '', snapshot: null })
        try {
          const snapshot = await api.settingsLock()
          setLockState({ loading: false, error: '', snapshot })
          return snapshot
        } catch (reason) {
          setLockState({ loading: false, error: errorMessage(reason), snapshot: null })
          throw reason
        }
      }

      useEffect(() => {
        let alive = true
        setLoading(true)
        api.getSettings().then(result => { if (alive) { setValue(result); setError('') } })
          .catch(reason => { if (alive) setError(errorMessage(reason)) })
          .finally(() => { if (alive) setLoading(false) })
        api.settingsLock().then(snapshot => {
          if (alive) setLockState({ loading: false, error: '', snapshot })
        }).catch(reason => {
          if (alive) setLockState({ loading: false, error: errorMessage(reason), snapshot: null })
        })
        return () => { alive = false }
      }, [api, loadId])

      const settings = value?.settings || {}
      const providers = value?.providers || []
      const presets = value?.presets || []
      const workflowPresets = Array.isArray(value?.rolePresets) ? value.rolePresets : []
      const configurationLocked = lockState.loading || Boolean(lockState.error) || typeof lockState.snapshot?.locked !== 'boolean' || lockState.snapshot.locked
      const lockReason = lockState.snapshot?.reasonCode === 'active-work' ? '存在未完成的规划或计划'
        : lockState.snapshot?.reasonCode === 'unlocked' ? '当前没有未完成工作' : '执行状态暂不可确认'
      const settingsRevision = Number.isSafeInteger(lockState.snapshot?.settingsRevision) ? lockState.snapshot.settingsRevision : '未知'
      const lockMessage = lockState.loading ? '正在读取最小执行锁状态，配置暂时只读。'
        : lockState.error ? `配置锁状态暂不可用：${lockState.error}`
          : typeof lockState.snapshot?.locked !== 'boolean' ? `配置锁状态未知，设置保持只读。设置修订号 ${settingsRevision}。`
            : lockState.snapshot.locked ? `当前执行配置已锁定：${lockReason}。设置修订号 ${settingsRevision}。`
              : `当前执行配置未锁定。设置修订号 ${settingsRevision}。`
      const executionDisabled = configurationLocked || busy
      const [pendingWorkflowId, setPendingWorkflowId] = useState('')
      function requestWorkflowChange(nextId) {
        if (executionDisabled || !workflowPresets.some(preset => preset.id === nextId)) return
        if (nextId === settings.workflowPresetId) return
        setPendingWorkflowId(nextId)
      }
      function confirmWorkflowChange() {
        if (executionDisabled || !pendingWorkflowId) return
        const target = workflowPresets.find(preset => preset.id === pendingWorkflowId)
        if (!target) return
        patchSettings({
          workflowPresetId: target.id,
          roles: instantiatePresetRoles(target, settings.roles),
        })
        setPendingWorkflowId('')
      }
      function patchSettings(patch) {
        if (executionDisabled || !value?.settings) return
        setValue(previous => ({ ...previous, settings: { ...(previous?.settings || {}), ...patch } }))
        setSaved(false)
      }
      function patchProfile(id, key, next) {
        if (executionDisabled) return
        setValue(previous => {
          const current = previous?.settings || {}
          if (id === 'router') return { ...previous, settings: { ...current, router: { ...(current.router || {}), [key]: next } } }
          const roles = Array.isArray(current.roles) ? current.roles : []
          return { ...previous, settings: { ...current, roles: roles.map(role => role?.id === id ? { ...role, [key]: next } : role) } }
        })
        setSaved(false)
      }
      function patchCommand(index, key, next) {
        const checks = Array.isArray(settings.commandChecks) ? settings.commandChecks : []
        patchSettings({ commandChecks: checks.map((check, row) => row === index ? { ...check, [key]: next } : check) })
      }
      function removeCommand(index) {
        const checks = Array.isArray(settings.commandChecks) ? settings.commandChecks : []
        patchSettings({ commandChecks: checks.filter((_, row) => row !== index) })
      }
      function addCommand() {
        const checks = Array.isArray(settings.commandChecks) ? settings.commandChecks : []
        patchSettings({ commandChecks: [...checks, { id: `check-${Date.now()}`, name: '新检查', executable: '', args: [], workingDirectory: '.', timeoutMs: 120000, required: true }] })
      }
      async function save(event) {
        event?.preventDefault?.()
        if (!value?.settings || executionDisabled) return
        setBusy(true)
        setError('')
        setSaved(false)
        try {
          const result = await api.updateSettings(settings)
          setValue(result)
          setSaved(true)
        } catch (reason) { setError(errorMessage(reason)) }
        finally { setBusy(false) }
      }

      function profileEditor(profile, router = false) {
        if (!profile) return null
        const profileOptions = optionsFrom(providers)
        const presetOptions = optionsFrom(presets)
        const models = modelOptions(providers, profile.provider)
        const idBase = `jw-profile-${profile.id}`
        const profileTitle = router ? 'Router · 只读' : profile.name || profile.id
        return h('fieldset', { className: `jw-profile${router ? ' jw-router-profile' : ''}` },
          h('legend', null, profileTitle),
          h('p', { className: 'jw-muted' }, profile.responsibility || ''),
          h('div', { className: 'jw-field-grid' },
            h('label', { className: 'jw-field', htmlFor: `${idBase}-provider` }, h('span', null, 'Provider'),
              h('input', { id: `${idBase}-provider`, value: profile.provider || '', list: `${idBase}-providers`, onChange: event => patchProfile(profile.id, 'provider', event.target.value), autoComplete: 'off' }),
              h('datalist', { id: `${idBase}-providers` }, profileOptions.map(item => h('option', { key: item.id, value: item.id }, item.label)))),
            h('label', { className: 'jw-field', htmlFor: `${idBase}-model` }, h('span', null, 'Model'),
              h('input', { id: `${idBase}-model`, value: profile.model || '', list: `${idBase}-models`, onChange: event => patchProfile(profile.id, 'model', event.target.value), autoComplete: 'off' }),
              h('datalist', { id: `${idBase}-models` }, models.map(item => h('option', { key: item.id, value: item.id }, item.label)))),
            h('label', { className: 'jw-field', htmlFor: `${idBase}-preset` }, h('span', null, 'Preset'),
              h('input', { id: `${idBase}-preset`, value: profile.presetId || '', list: `${idBase}-presets`, onChange: event => patchProfile(profile.id, 'presetId', event.target.value), autoComplete: 'off' }),
              h('datalist', { id: `${idBase}-presets` }, presetOptions.map(item => h('option', { key: item.id, value: item.id }, item.label)))),
          ),
          h('label', { className: 'jw-field', htmlFor: `${idBase}-prompt` }, h('span', null, 'System prompt'),
            h('textarea', { id: `${idBase}-prompt`, rows: 5, value: profile.systemPrompt || '', onChange: event => patchProfile(profile.id, 'systemPrompt', event.target.value) })),
          h('div', { className: 'jw-field-grid' },
            h('label', { className: 'jw-field', htmlFor: `${idBase}-rules` }, h('span', null, 'Rules · 每行一条'),
              h('textarea', { id: `${idBase}-rules`, rows: 4, value: lines(profile.rules), onChange: event => patchProfile(profile.id, 'rules', parseLines(event.target.value)) })),
            h('label', { className: 'jw-field', htmlFor: `${idBase}-skills` }, h('span', null, 'Skills · 每行一条'),
              h('textarea', { id: `${idBase}-skills`, rows: 4, value: lines(profile.skills), onChange: event => patchProfile(profile.id, 'skills', parseLines(event.target.value)) })),
          ),
          router
            ? h('p', { className: 'jw-readonly-note', role: 'note' }, 'Router 固定为只读模式，写入范围为空。')
            : h('div', { className: 'jw-field-grid jw-access-grid' },
              h('label', { className: 'jw-field', htmlFor: `${idBase}-access` }, h('span', null, 'Access mode'),
                h('select', { id: `${idBase}-access`, value: profile.accessMode || 'read', onChange: event => patchProfile(profile.id, 'accessMode', event.target.value) },
                  h('option', { value: 'read' }, '只读'), h('option', { value: 'write' }, '可写'))),
              h('label', { className: 'jw-field', htmlFor: `${idBase}-scopes` }, h('span', null, 'Write scopes · 每行一个相对路径'),
                h('textarea', { id: `${idBase}-scopes`, rows: 3, value: lines(profile.writeScopes), disabled: profile.accessMode !== 'write', onChange: event => patchProfile(profile.id, 'writeScopes', parseLines(event.target.value)), placeholder: '例如：src/\ntest/' })),
            ),
        )
      }

      if (loading && !value) return h('div', { className: 'jw-page jw-config-page' }, h('p', { className: 'jw-loading', role: 'status' }, '正在读取设置…'))
      if (!value && error) return h('div', { className: 'jw-page jw-config-page' }, h('section', { className: 'jw-load-error', role: 'alert' }, h('h1', null, '设置暂时不可用'), h('p', null, error), h('button', { type: 'button', className: 'jw-button', onClick: () => setLoadId(id => id + 1) }, '重试')))
      if (!value) return null

      const roles = Array.isArray(settings.roles) ? settings.roles : []
      const commands = Array.isArray(settings.commandChecks) ? settings.commandChecks : []
      const showWorkers = focus === 'all' || focus === 'workers'
      const showRules = focus === 'all' || focus === 'rules'
      const selectedWorkflow = workflowPresets.find(preset => preset.id === settings.workflowPresetId)
      const pendingWorkflow = workflowPresets.find(preset => preset.id === pendingWorkflowId)
      const phaseRoleNames = new Map((selectedWorkflow?.roles || []).map(role => [role.id, role.name]))
      return h('form', { className: 'jw-page jw-config-page', onSubmit: save },
        h('header', { className: 'jw-page-head' }, h('div', null,
          h('p', { className: 'jw-kicker' }, focus === 'rules' ? '绳墨' : focus === 'workers' ? '百工' : '经纬设置'),
          h('h1', null, focus === 'rules' ? '把检查与审批写清楚' : focus === 'workers' ? '配置工作流角色' : '配置协作工序'),
          h('p', { className: 'jw-lead' }, '设置仅在保存后生效；角色权限与命令白名单由经纬后端校验。')),
          h('div', { className: 'jw-savebar' }, saved && h('span', { className: 'jw-saved', role: 'status' }, '设置已保存'),
            h('button', { className: 'jw-button jw-button-primary', type: 'submit', disabled: executionDisabled }, busy ? '保存中…' : '保存设置'))),
        h('section', { className: `jw-notice${lockState.error ? ' jw-notice-error' : ''}`, role: lockState.error ? 'alert' : 'status' },
          lockState.error
            ? h(React.Fragment, null, h('span', null, lockMessage), h('button', { id: 'jw-refresh-lock', type: 'button', className: 'jw-button jw-button-quiet', disabled: lockState.loading || busy, onClick: () => refreshConfigurationLock().catch(() => {}) }, '重试锁状态'))
            : h('span', null, lockMessage)),
        h('fieldset', { className: 'jw-config-controls', disabled: executionDisabled },
          error && h('p', { className: 'jw-notice jw-notice-error', role: 'alert' }, error),
          showWorkers && h('div', { className: 'jw-config-section' },
            h('h2', null, '百工'),
            h('p', { className: 'jw-muted' }, '经纬 Router 始终只读；当前工作流定义 Worker 分工与建议阶段。角色默认只读，写入须配置明确范围。'),
            h('section', { className: 'jw-workflow-picker', 'aria-labelledby': 'jw-workflow-heading' },
              h('h3', { id: 'jw-workflow-heading' }, '工作流预设'),
              h('label', { className: 'jw-field', htmlFor: 'jw-workflow-preset' }, h('span', null, '选择工作流'),
                h('select', { id: 'jw-workflow-preset', 'aria-label': '选择工作流预设', disabled: executionDisabled, value: settings.workflowPresetId || '', onChange: event => requestWorkflowChange(event.target.value) },
                  workflowPresets.map(preset => h('option', { key: preset.id, value: preset.id }, preset.label)))),
              selectedWorkflow?.description && h('p', { className: 'jw-muted' }, selectedWorkflow.description),
              pendingWorkflow && h('div', { className: 'jw-workflow-confirm', role: 'group', 'aria-label': '确认工作流切换' },
                h('p', null, `切换到「${pendingWorkflow.label}」会重置角色提示词、规则、技能与权限；同 ID 角色仅保留模型和 DSH 会话预设偏好。`),
                h('div', { className: 'jw-actions' },
                  h('button', { type: 'button', className: 'jw-button jw-button-primary', onClick: confirmWorkflowChange }, '确认切换工作流'),
                  h('button', { type: 'button', className: 'jw-button jw-button-quiet', onClick: () => setPendingWorkflowId('') }, '取消切换'))),
              selectedWorkflow?.phases?.length ? h('div', { className: 'jw-workflow-phases' },
                h('h4', null, '建议阶段'),
                h('ol', null, selectedWorkflow.phases.map(phase => h('li', { key: phase.id },
                  h('strong', null, phase.title), h('span', null, ` · ${phaseRoleNames.get(phase.roleId) || phase.roleId}`),
                  phase.dependsOn?.length ? h('small', null, `依赖：${phase.dependsOn.join('、')}`) : null)))) : null),
            profileEditor(settings.router, true),
            roles.length ? roles.map(profile => profileEditor(profile)) : h(EmptyState, { title: '尚无 Worker 配置', detail: '设置回执没有提供 Worker profile。' })),
          showRules && h('div', { className: 'jw-config-section' },
            h('h2', null, '绳墨'),
            h('div', { className: 'jw-field-grid' },
              h('label', { className: 'jw-field', htmlFor: 'jw-repo-path' }, h('span', null, '仓库路径'),
                h('input', { id: 'jw-repo-path', value: settings.repoPath || '', onChange: event => patchSettings({ repoPath: event.target.value }), placeholder: '绝对路径' })),
              h('label', { className: 'jw-field', htmlFor: 'jw-attempts' }, h('span', null, '最大尝试次数'),
                h('input', { id: 'jw-attempts', type: 'number', min: 1, max: 10, step: 1, value: settings.maxAttempts ?? 3, onChange: event => patchSettings({ maxAttempts: Number(event.target.value) }) })),
            ),
            h('div', { className: 'jw-approval-row' },
              h('label', { className: 'jw-check' }, h('input', { type: 'checkbox', checked: settings.requirePlanApproval !== false, onChange: event => patchSettings({ requirePlanApproval: event.target.checked }) }), '计划开始前需要人工审批'),
              h('label', { className: 'jw-check' }, h('input', { type: 'checkbox', checked: settings.requireFinalApproval !== false, onChange: event => patchSettings({ requireFinalApproval: event.target.checked }) }), '最终交付需要人工审批')),
            h('div', { className: 'jw-command-head' }, h('div', null, h('h3', null, '命令白名单'), h('p', { className: 'jw-muted' }, '每条命令单独运行；argv 按行填写，不经过 shell。')), h('button', { type: 'button', className: 'jw-button jw-button-quiet', onClick: addCommand }, '添加命令')),
            commands.length ? h('div', { className: 'jw-command-list' }, commands.map((command, index) => h('fieldset', { className: 'jw-command', key: command?.id || index },
              h('legend', null, command?.name || command?.id || `命令 ${index + 1}`),
              h('div', { className: 'jw-field-grid' },
                h('label', { className: 'jw-field', htmlFor: `jw-check-${index}-name` }, h('span', null, '名称'), h('input', { id: `jw-check-${index}-name`, value: command?.name || '', onChange: event => patchCommand(index, 'name', event.target.value) })),
                h('label', { className: 'jw-field', htmlFor: `jw-check-${index}-id` }, h('span', null, 'ID'), h('input', { id: `jw-check-${index}-id`, value: command?.id || '', onChange: event => patchCommand(index, 'id', event.target.value) })),
                h('label', { className: 'jw-field', htmlFor: `jw-check-${index}-exe` }, h('span', null, 'Executable'), h('input', { id: `jw-check-${index}-exe`, value: command?.executable || '', onChange: event => patchCommand(index, 'executable', event.target.value), placeholder: 'node' })),
                h('label', { className: 'jw-field', htmlFor: `jw-check-${index}-cwd` }, h('span', null, 'CWD · 仓库内相对路径'), h('input', { id: `jw-check-${index}-cwd`, value: command?.workingDirectory || '.', onChange: event => patchCommand(index, 'workingDirectory', event.target.value) })),
                h('label', { className: 'jw-field', htmlFor: `jw-check-${index}-args` }, h('span', null, 'ARGV · 每行一个参数'), h('textarea', { id: `jw-check-${index}-args`, rows: 3, value: lines(command?.args), onChange: event => patchCommand(index, 'args', parseLines(event.target.value)), placeholder: 'test\n--runInBand' })),
                h('label', { className: 'jw-field', htmlFor: `jw-check-${index}-timeout` }, h('span', null, '超时 · 毫秒'), h('input', { id: `jw-check-${index}-timeout`, type: 'number', min: 1000, max: 3600000, step: 1000, value: command?.timeoutMs ?? 120000, onChange: event => patchCommand(index, 'timeoutMs', Number(event.target.value)) })),
              ),
              h('div', { className: 'jw-command-foot' }, h('label', { className: 'jw-check' }, h('input', { type: 'checkbox', checked: command?.required !== false, onChange: event => patchCommand(index, 'required', event.target.checked) }), '必需检查'), h('button', { type: 'button', className: 'jw-button jw-button-quiet', onClick: () => removeCommand(index) }, '移除此命令'))
            ))) : h(EmptyState, { title: '还没有白名单命令', detail: '添加可执行文件、参数、工作目录与超时。' })),
          h('footer', { className: 'jw-save-footer' }, h('button', { className: 'jw-button jw-button-primary', type: 'submit', disabled: executionDisabled }, busy ? '保存中…' : '保存设置')),
        ),
      )
    }

    return {
      name: 'dsh-jingwei',
      inject: ['slots', 'connection', 'uiSession'],
      apply(ctx) {
        const connection = ctx.get('connection')
        const api = createApi((...args) => connection.rpc.call(...args))
        let workspace
        try { workspace = ctx.get?.('uiWorkspace', false) } catch {}
        const openSession = typeof workspace?.openSession === 'function'
          ? sessionId => workspace.openSession(sessionId)
          : undefined
        let current
        try { current = ctx.get('uiSession')?.adapter?.current } catch {}
        ctx.slots.inject('conversation.view', () => ctx.slots.register(
          { name: 'conversation.view', id: 'dsh-jingwei', order: 38, label: () => '经纬图' },
          ({ sessionId }) => h(Styled, { api }, h(ConversationView, { api, sessionId, current, openSession })),
        ))
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'dsh-jingwei', order: 49, label: () => '经纬' },
          () => h(Styled, { api }, h(SettingsView, { api })),
        ))
      },
      __test: { createApi, sourceSessionId, statusLabel, optionsFrom, modelOptions, orderedNodes, ConversationView, PlanBoard, SettingsView, RouteNode, Styled },
    }
  },
})
