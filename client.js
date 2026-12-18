window.__ModuleLoader__.load({
  id: 'dsh-jingwei',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React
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
      return h('article', { className: `jw-route-node jw-node-${node?.status || 'unknown'}`, 'data-node-id': node?.id || '' },
        h('span', { className: 'jw-route-pin', 'aria-hidden': true }, String(index + 1).padStart(2, '0')),
        h('div', { className: 'jw-route-content' }, ...blocks))
    }

    function PlanBoard({ snapshot, sourceReady, busy, actions, openSession }) {
      const plans = Array.isArray(snapshot?.plans) ? snapshot.plans : []
      const requests = Array.isArray(snapshot?.planningRequests) ? snapshot.planningRequests : []
      const [selectedId, setSelectedId] = useState('')
      const [goal, setGoal] = useState('')
      const [notice, setNotice] = useState('')
      const [rejectTarget, setRejectTarget] = useState(null)
      const [reason, setReason] = useState('')
      const [safeNode, setSafeNode] = useState('')
      const [sessionErrors, setSessionErrors] = useState({})
      const canOpenSession = typeof openSession === 'function'
      const selected = plans.find(plan => plan?.id === selectedId) || plans[0]
      const nodes = orderedNodes(selected?.nodes)
      const workflowSnapshot = selected ? workflowSnapshotForPlan(selected, []) : null
      const roleLabels = new Map((workflowSnapshot?.roles || []).map(role => [role.id, role.name || role.id]))
      const nodeTitles = new Map((Array.isArray(selected?.nodes) ? selected.nodes : []).map(node => [node?.id, node?.title]))
      const planRejecting = rejectTarget?.kind === 'plan' && rejectTarget.planId === selected?.id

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

      const planItems = plans.map(plan => {
        const choiceChildren = [
          h('span', { className: 'jw-plan-choice-title' }, plan?.title || '未命名计划'),
          h(StatusTag, { value: plan?.status }),
          h('span', { className: 'jw-plan-repo' }, plan?.repoPath || '仓库路径未记录'),
        ]
        const choice = h('button', {
          type: 'button', className: `jw-plan-choice${selected?.id === plan?.id ? ' is-selected' : ''}`,
          'aria-pressed': selected?.id === plan?.id, disabled: !!busy, onClick: () => setSelectedId(plan?.id || ''),
        }, ...choiceChildren)
        return h('li', { key: plan?.id }, choice)
      })
      const planList = plans.length
        ? h('ul', { className: 'jw-plan-list' }, ...planItems)
        : h(EmptyState, { title: '还没有计划', detail: '提交一个目标后，Router 会整理任务与依赖。' })
      const requestItems = requests.map((request, index) => {
        const title = h('div', { className: 'jw-request-title' },
          h('strong', null, request?.goal || request?.title || '规划请求'), h(StatusTag, { value: request?.status }))
        const ids = [request?.taskId && `任务 ${request.taskId}`, request?.planId && `计划 ${request.planId}`, request?.requestId && `请求 ${request.requestId}`].filter(Boolean)
        const meta = h('p', { className: 'jw-muted' }, ids.join(' · ') || '等待 Router 回执')
        return h('li', { key: request?.requestId || `${request?.taskId || 'request'}-${index}` }, title, meta)
      })
      const requestList = requests.length
        ? h('ol', { className: 'jw-request-list' }, ...requestItems)
        : h(EmptyState, { title: '暂无规划请求', detail: '提交目标后，回执会保留在这里。' })
      const overview = h('div', { className: 'jw-overview-grid' },
        h(Panel, { title: '计划', note: `${plans.length} 项` }, planList),
        h(Panel, { title: 'Router 请求', note: `${requests.length} 条` }, requestList))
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
          ? h(Panel, { title: '依赖路线', note: '节点按依赖顺序排列；连线表示协作推进路径。', className: 'jw-route-panel' },
            h('div', { className: 'jw-route' }, ...nodes.map((node, index) => h(RouteNode, {
              key: node?.id || index, node: { ...node, planId: selected.id }, index, nodeTitles, roleLabels,
              sourceReady, busy, rejectTarget, reason, setReason, safeNode, setSafeNode,
              onReject: startReject,
              onGate: (targetNode, gate, decision, gateReason = '') => decideGate({ ...targetNode, planId: selected.id }, gate, decision, gateReason),
              onRecover: (targetNode, action) => actions.recover(selected.id, targetNode.id, action)
                .then(() => setSafeNode('')).catch(error => setNotice(`节点恢复失败：${errorMessage(error)}`)),
            }))))
          : h(Panel, { title: '依赖路线' }, h(EmptyState, { title: '计划还没有节点', detail: '等待 Router 提交包含依赖与验收标准的计划。' }))
        detailChildren.push(routePanel)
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
        detail = h('div', { className: 'jw-plan-detail' }, ...detailChildren)
      }

      const head = h('header', { className: 'jw-page-head' },
        h('div', null, h('p', { className: 'jw-kicker' }, '经纬图'), h('h1', null, '让协作沿路线前进'),
          h('p', { className: 'jw-lead' }, '查看计划依赖、交付进度与需要人工判断的门禁。')),
        h('div', { className: 'jw-sequence', 'aria-label': `事件序号 ${snapshot?.lastSeq ?? 0}，任务游标 ${snapshot?.taskEventCursor ?? 0}` },
          h('span', null, `事件 ${snapshot?.lastSeq ?? 0}`), h('span', null, `游标 ${snapshot?.taskEventCursor ?? 0}`)))
      const pageChildren = [head]
      if (!sourceReady) pageChildren.push(h('p', { className: 'jw-notice', role: 'note' }, '当前没有来源会话，规划与审批操作已停用。请从会话页面打开经纬图。'))
      if (snapshot?.lastError) pageChildren.push(h('p', { className: 'jw-notice jw-notice-error', role: 'status' }, `最近记录：${text(snapshot.lastError)}`))
      pageChildren.push(requestForm, overview, detail)
      return h('div', { className: 'jw-page' }, ...pageChildren)
    }

    function ConversationView({ api, sessionId, current, initialSnapshot = null, openSession }) {
      const sourceId = sourceSessionId(sessionId, current)
      const [tab, setTab] = useState('map')
      const [snapshot, setSnapshot] = useState(initialSnapshot)
      const [loading, setLoading] = useState(!initialSnapshot)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState('')
      const [refreshId, setRefreshId] = useState(0)

      async function refresh(quiet = false) {
        if (!quiet) setLoading(true)
        setError('')
        try {
          const value = await api.snapshot(sourceId)
          setSnapshot(value)
          return value
        } catch (reason) {
          setError(errorMessage(reason))
          throw reason
        } finally { if (!quiet) setLoading(false) }
      }

      useEffect(() => {
        if (initialSnapshot) return undefined
        let alive = true
        setLoading(true)
        api.snapshot(sourceId).then(value => { if (alive) { setSnapshot(value); setError('') } })
          .catch(reason => { if (alive) setError(errorMessage(reason)) })
          .finally(() => { if (alive) setLoading(false) })
        return () => { alive = false }
      }, [api, sourceId, refreshId, initialSnapshot])

      async function mutate(name, operation, refreshAfter = false) {
        setBusy(name)
        setError('')
        try {
          const value = await operation()
          if (refreshAfter) await refresh(true)
          else setSnapshot(value)
          return value
        } catch (reason) {
          setError(errorMessage(reason))
          throw reason
        } finally { setBusy('') }
      }

      const actions = {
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
          }, label))),
        h('div', { id: 'jw-workspace', role: 'tabpanel', 'aria-labelledby': `jw-tab-${tab}`, className: 'jw-workspace' },
          tab === 'map' && (loading && !snapshot
            ? h('p', { className: 'jw-loading', role: 'status' }, '正在读取计划与事件…')
            : error && !snapshot
              ? h('section', { className: 'jw-load-error', role: 'alert' }, h('h1', null, '经纬暂时不可用'), h('p', null, error), h('button', { type: 'button', className: 'jw-button', onClick: () => setRefreshId(value => value + 1) }, '重试'))
              : h(React.Fragment, null,
                h('div', { className: 'jw-toolbar' }, error && h('p', { className: 'jw-notice jw-notice-error', role: 'alert' }, error),
                  h('button', { type: 'button', className: 'jw-button jw-button-quiet', disabled: loading, onClick: () => refresh().catch(() => {}) }, loading ? '刷新中…' : '刷新快照')),
                h(PlanBoard, { snapshot: snapshot || {}, sourceReady: !!sourceId, busy, actions, openSession }))),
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
          const snapshot = await api.snapshot(null)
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
        api.snapshot(null).then(snapshot => {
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
      const configurationLocked = lockState.loading || Boolean(lockState.error) || isConfigurationLocked(lockState.snapshot)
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
        (lockState.error || lockState.loading || configurationLocked) && h('section', { className: `jw-notice${lockState.error ? ' jw-notice-error' : ''}`, role: lockState.error ? 'alert' : 'status' },
          lockState.error
            ? h(React.Fragment, null, h('span', null, `配置锁状态暂不可用：${lockState.error}`), h('button', { id: 'jw-refresh-lock', type: 'button', className: 'jw-button jw-button-quiet', disabled: lockState.loading || busy, onClick: () => refreshConfigurationLock().catch(() => {}) }, '重试锁状态'))
            : h('span', null, lockState.loading ? '正在读取全局执行锁，配置暂时只读。' : `当前执行配置已锁定：${lockState.snapshot?.configurationLockReason || '存在未完成的规划或计划'}。`)),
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
