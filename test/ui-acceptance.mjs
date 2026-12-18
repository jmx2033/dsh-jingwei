import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [clientSource, css] = await Promise.all([
  readFile(path.join(root, 'client.js'), 'utf8'),
  readFile(path.join(root, 'client.css'), 'utf8'),
])
let chromium
try { ({ chromium } = await import('playwright')) } catch {}

test('renders the real client at desktop and mobile widths without overflow', {
  skip: chromium ? false : 'Playwright is not installed in this workspace',
}, async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;min-height:100%;background:#f4f0e7}</style><style>${css}</style></head><body><div id="root"></div><script>window.__ModuleLoader__={load(registration){window.__jwRegistration=registration}}</script></body></html>`
    await page.setContent(html)
    await page.addScriptTag({ content: clientSource })
    const fixtures = {
      snapshot: {
        plans: [{
          id: 'plan-demo', title: '离线导入交付', goal: '为桌面端补齐离线导入，并提供可复现的验收记录。'.repeat(4),
          repoPath: 'D:/workspace/offline-import', status: 'awaitingApproval', version: 3,
          nodes: [
            { id: 'verify', title: '运行验收并整理长输出', roleId: 'tester', dependsOn: ['implement'], status: 'blocked', attempt: 2,
              progress: [{ at: '2026-12-16T20:00:00+08:00', phase: 'check', summary: '发现一个需要人工确认的长错误输出。' }],
              gates: [{ id: 'human-review', type: 'human', required: true, status: 'awaitingHuman', evidence: '请核对离线场景的回执。' }],
              result: { summary: '测试输出保留完整证据。'.repeat(8), changedFiles: ['src/import/offline-loader.js'], openIssues: ['确认旧版本文件的迁移策略。'],
                artifacts: [{ id: 'report-1', kind: 'report', title: '验收记录', path: 'artifacts/acceptance-report.md', description: '离线导入测试的记录。'.repeat(5) }],
                checks: [{ name: 'node test/import.test.mjs', status: 'failed', summary: '缺少一条缓存回收断言。', output: 'Error: expected a stable import cursor\n'.repeat(20) }],
              } },
            { id: 'implement', title: '实现断网导入流程', roleId: 'implementer', dependsOn: ['plan'], status: 'running', attempt: 1,
              progress: [{ at: '2026-12-16T19:30:00+08:00', phase: 'modify', summary: '补充本地队列与重复导入检查。' }], gates: [], result: { summary: '实现与回归检查仍在进行。' } },
            { id: 'plan', title: '确定导入契约', roleId: 'planner', dependsOn: [], status: 'done', attempt: 1,
              progress: [{ at: '2026-12-16T18:00:00+08:00', phase: 'plan', summary: '契约与验收步骤已整理。' }], gates: [{ id: 'contract-check', type: 'review', required: true, status: 'passed', evidence: '契约检查通过。' }],
              result: { summary: '完成接口契约。', artifacts: [{ id: 'contract', kind: 'contract', title: '导入契约' }], checks: [{ name: '契约审查', status: 'passed' }] } },
          ],
        }],
        planningRequests: [{ requestId: 'request-1', taskId: 'task-1', planId: 'plan-demo', status: 'completed', goal: '补齐离线导入功能。' }],
        roleSessions: [{ roleId: 'planner', sessionId: 'session-planner', status: 'completed' }],
        taskEventCursor: 18, lastSeq: 28, lastError: '',
      },
      settings: {
        settings: {
          repoPath: 'D:/workspace/offline-import', maxAttempts: 3, requirePlanApproval: true, requireFinalApproval: true,
          router: { id: 'router', name: 'Router', responsibility: '拆解目标、安排依赖与汇总结果。', provider: 'local', model: 'router-v1', presetId: 'dsh-stack', systemPrompt: '只规划与派活。', rules: ['提交规划前核对依赖。'], skills: [], accessMode: 'read', writeScopes: [] },
          roles: [
            { id: 'planner', name: '策划', responsibility: '整理任务契约。', provider: 'local', model: 'planner-v1', presetId: 'dsh-stack', systemPrompt: '只规划。', rules: ['每项有验收标准。'], skills: ['st-plan-loop'], accessMode: 'read', writeScopes: [] },
            { id: 'implementer', name: '实现', responsibility: '修改已批准的文件。', provider: 'local', model: 'coder-v1', presetId: 'dsh-stack', systemPrompt: '遵守写入范围。', rules: [], skills: [], accessMode: 'write', writeScopes: ['src/', 'test/'] },
            { id: 'tester', name: '测试', responsibility: '运行验收。', provider: 'local', model: 'tester-v1', presetId: 'standard', systemPrompt: '记录真实结果。', rules: [], skills: [], accessMode: 'read', writeScopes: [] },
          ],
          commandChecks: [{ id: 'import-test', name: '离线导入单测', executable: 'node', args: ['test/import.test.mjs'], workingDirectory: '.', timeoutMs: 120000, required: true }],
        },
        providers: [{ id: 'local', label: '本地模型', models: [{ id: 'router-v1', label: 'Router v1' }, { id: 'coder-v1', label: 'Coder v1' }, { id: 'tester-v1', label: 'Tester v1' }, { id: 'planner-v1', label: 'Planner v1' }] }],
        presets: [{ id: 'dsh-stack', label: 'DeepSeek Stack' }, { id: 'standard', label: 'Standard' }],
      },
    }
    await page.evaluate(fixtures => {
      const React = {
        Fragment: Symbol.for('jingwei.fragment'),
        createElement(type, props, ...children) {
          const childList = children.flat(Infinity).filter(child => child !== false && child !== true && child != null)
          const nextProps = { ...(props || {}) }
          if (childList.length === 1) nextProps.children = childList[0]
          else if (childList.length > 1) nextProps.children = childList
          return { type, props: nextProps, children: childList }
        },
        useState(initial) {
          const state = activeHooks.values
          const slot = activeHooks.index++
          if (!Object.prototype.hasOwnProperty.call(state, slot)) state[slot] = typeof initial === 'function' ? initial() : initial
          return [state[slot], value => { state[slot] = typeof value === 'function' ? value(state[slot]) : value }]
        },
        useEffect() {},
      }
      let activeHooks = { values: [], index: 0 }
      const plugin = window.__jwRegistration.factory(name => name === 'react' ? React : undefined)
      const apiCalls = []
      const api = {
        snapshot: async () => fixtures.snapshot,
        getSettings: async () => fixtures.settings,
        updateSettings: async value => value,
        planDecision: async value => apiCalls.push(value),
      }
      function renderTree(tree, parent, path = 'root') {
        if (Array.isArray(tree)) { tree.forEach((child, index) => renderTree(child, parent, `${path}.${index}`)); return }
        if (tree == null || tree === false || tree === true) return
        if (typeof tree === 'string' || typeof tree === 'number') { parent.append(document.createTextNode(String(tree))); return }
        if (typeof tree.type === 'function') {
          const previous = activeHooks
          const seed = tree.type.name === 'SettingsView' ? [fixtures.settings, false, '', false, false, 0] : []
          activeHooks = { values: seed, index: 0 }
          const output = tree.type(tree.props)
          activeHooks = previous
          renderTree(output, parent, `${path}.${tree.type.name}`)
          return
        }
        if (tree.type === React.Fragment) { renderTree(tree.children, parent, path); return }
        const element = document.createElement(tree.type)
        for (const [key, value] of Object.entries(tree.props || {})) {
          if (key === 'children' || key === 'key' || key === 'ref' || value == null || key.startsWith('on')) continue
          if (key === 'className') element.className = value
          else if (key === 'htmlFor') element.htmlFor = value
          else if (['disabled', 'checked', 'required', 'multiple'].includes(key)) element[key] = !!value
          else if (key === 'value' || key === 'rows' || key === 'tabIndex' || key === 'type') element[key] = value
          else element.setAttribute(key, String(value))
        }
        for (const [key, handler] of Object.entries(tree.props || {})) {
          if (key === 'onClick' && typeof handler === 'function') element.addEventListener('click', handler)
          if (key === 'onChange' && typeof handler === 'function') element.addEventListener('change', handler)
          if (key === 'onSubmit' && typeof handler === 'function') element.addEventListener('submit', event => { event.preventDefault(); handler(event) })
        }
        parent.append(element)
        tree.children.forEach((child, index) => renderTree(child, element, `${path}.${index}`))
      }
      function measure(view) {
        return {
          view,
          width: document.documentElement.clientWidth,
          documentWidth: document.documentElement.scrollWidth,
          bodyWidth: document.body.scrollWidth,
          buttons: [...document.querySelectorAll('button')].map(button => ({ label: button.innerText.trim(), height: Math.round(button.getBoundingClientRect().height), disabled: button.disabled })),
          controls: [...document.querySelectorAll('input:not([type="checkbox"]),textarea,select')].map(control => Math.round(control.getBoundingClientRect().height)),
          tabs: [...document.querySelectorAll('[role="tab"]')].map(tab => tab.innerText.trim()),
          routeNodes: [...document.querySelectorAll('.jw-route-node')].map(node => node.dataset.nodeId),
          profiles: document.querySelectorAll('.jw-profile').length,
          commandChecks: document.querySelectorAll('.jw-command').length,
          workerFields: document.querySelectorAll('[id$="-access"]').length,
          hasProgress: document.body.innerText.includes('进展'),
          hasArtifact: document.body.innerText.includes('验收记录'),
          hasGate: document.body.innerText.includes('批准门禁'),
          actionCalls: apiCalls.length,
        }
      }
      function paint(view) {
        const root = document.getElementById('root')
        root.replaceChildren()
        const element = view === 'settings'
          ? plugin.__test.SettingsView({ api, focus: 'all' })
          : plugin.__test.ConversationView({ api, sessionId: 'session-demo', initialSnapshot: fixtures.snapshot })
        renderTree(element, root)
        return measure(view)
      }
      window.__jwPaint = paint
    }, fixtures)

    const artifactDir = path.join(root, 'test', 'artifacts')
    await mkdir(artifactDir, { recursive: true })
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      const map = await page.evaluate(() => window.__jwPaint('map'))
      assert.equal(map.width, viewport.width)
      assert.ok(map.documentWidth <= viewport.width, `document overflow at ${viewport.width}px: ${map.documentWidth}px`)
      assert.ok(map.bodyWidth <= viewport.width, `body overflow at ${viewport.width}px: ${map.bodyWidth}px`)
      assert.deepEqual(map.tabs, ['经纬图', '百工', '绳墨'])
      assert.deepEqual(map.routeNodes, ['plan', 'implement', 'verify'])
      assert.ok(map.buttons.filter(button => button.label).every(button => button.height >= 44), 'a map button is smaller than 44px')
      assert.ok(map.controls.every(height => height >= 44), 'a map form control is smaller than 44px')
      assert.equal(map.hasProgress, true)
      assert.equal(map.hasArtifact, true)
      assert.equal(map.hasGate, true)
      assert.equal(map.actionCalls, 0, 'rendering must not auto-approve a plan')
      await page.screenshot({ path: path.join(artifactDir, `jingwei-${viewport.width}.png`), fullPage: true })

      const settings = await page.evaluate(() => window.__jwPaint('settings'))
      assert.equal(settings.width, viewport.width)
      assert.ok(settings.documentWidth <= viewport.width, `settings overflow at ${viewport.width}px: ${settings.documentWidth}px`)
      assert.ok(settings.bodyWidth <= viewport.width, `settings body overflow at ${viewport.width}px: ${settings.bodyWidth}px`)
      assert.equal(settings.profiles, 4)
      assert.equal(settings.commandChecks, 1)
      assert.equal(settings.workerFields, 3)
      assert.ok(settings.controls.every(height => height >= 44), 'a settings control is smaller than 44px')
    }
  } finally { await browser.close() }
})
