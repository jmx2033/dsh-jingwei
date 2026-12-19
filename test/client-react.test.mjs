import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function setup(t, clientSource = source) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  const errors = []
  const originalError = console.error
  console.error = (...args) => { errors.push(args.map(String).join(' ')) }
  let unmounted = false
  let postUnmountStateCalls = 0
  const stateSetters = new WeakMap()
  const measuredReact = {
    ...React,
    useState(initial) {
      const [value, setValue] = React.useState(initial)
      // Preserve React's stable setter identity while observing calls it silently ignores after unmount.
      if (!stateSetters.has(setValue)) stateSetters.set(setValue, next => {
        if (unmounted) postUnmountStateCalls++
        setValue(next)
      })
      return [value, stateSetters.get(setValue)]
    },
  }
  let registration
  dom.window.__ModuleLoader__ = { load(value) { registration = value } }
  vm.runInNewContext(clientSource, { window: dom.window, document: dom.window.document, console, Date, Math, JSON, Map, Set, String, Array, Object, Promise })
  const plugin = registration.factory(name => name === 'react' ? measuredReact : undefined)
  const container = dom.window.document.getElementById('root')
  const root = createRoot(container)
  const unmount = async () => {
    if (!unmounted) await act(async () => {
      root.unmount()
      unmounted = true
    })
  }
  t.after(async () => {
    try {
      await unmount()
      assert.deepEqual(errors, [], 'real React rendering must not emit errors or lifecycle warnings')
    } finally {
      console.error = originalError
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete globalThis[key]
      }
      dom.window.close()
    }
  })
  return {
    plugin, container, document: dom.window.document, unmount,
    get postUnmountStateCalls() { return postUnmountStateCalls },
    render: async (Component, props) => act(async () => root.render(React.createElement(Component, props))),
    button(label) {
      const button = [...container.querySelectorAll('button')].find(item => item.textContent.trim() === label)
      assert.ok(button, `missing button: ${label}`)
      return button
    },
    click: async element => act(async () => element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))),
  }
}

function snapshot(owner, status = 'awaitingApproval') {
  return { lastSeq: owner === 'A' ? 10 : 20, taskEventCursor: 2, plans: [{ id: `plan-${owner}`, title: `Owner ${owner} plan`, status, nodes: [] }], planningRequests: [] }
}

test('real React keeps mutation locks per owner and ignores responses from an earlier owner epoch', async t => {
  const view = setup(t)
  const a = snapshot('A')
  const b = snapshot('B')
  const pending = []
  const api = {
    planDecision(payload) {
      const result = deferred()
      pending.push({ ...result, owner: payload.sourceSessionId })
      return result.promise
    },
  }
  const render = (sessionId, initialSnapshot) => view.render(view.plugin.__test.ConversationView, { api, sessionId, initialSnapshot })
  await render('session-a', a)
  await view.click(view.button('批准计划'))
  await render('session-b', b)
  assert.match(view.container.textContent, /Owner B plan/)
  assert.doesNotMatch(view.container.textContent, /Owner A plan/)
  await view.click(view.button('批准计划'))
  await act(async () => pending[0].resolve(a))
  assert.match(view.container.textContent, /Owner B plan/)
  assert.equal(view.button('批准计划').disabled, true, 'settling A must not clear the pending B mutation')
  await render('session-a', a)
  assert.equal(view.button('批准计划').disabled, false, 'returning to A must not retain its settled mutation lock')
  await view.click(view.button('批准计划'))
  await act(async () => pending[1].resolve(b))
  assert.match(view.container.textContent, /Owner A plan/)
  assert.doesNotMatch(view.container.textContent, /Owner B plan/)
  assert.equal(view.button('批准计划').disabled, true, 'settling B must not clear a newer A mutation')
  await act(async () => pending[2].resolve(a))
  assert.equal(view.button('批准计划').disabled, false)
  assert.deepEqual(pending.map(item => item.owner), ['session-a', 'session-b', 'session-a'])
})

test('real React moves inbox focus to the keyboard-focusable plan detail', async t => {
  const view = setup(t)
  await view.render(view.plugin.__test.ConversationView, { api: {}, sessionId: 'session-a', initialSnapshot: snapshot('A') })
  const inbox = view.container.querySelector('.jw-inbox-item')
  assert.ok(inbox)
  await view.click(inbox)
  const detail = view.container.querySelector('#jw-plan-detail')
  assert.ok(detail)
  assert.equal(detail.tabIndex, -1)
  assert.equal(view.document.activeElement, detail)
})

test('real React drops an in-flight event page when its source owner is replaced', async t => {
  const view = setup(t)
  const events = deferred()
  const calls = []
  const api = { eventSummary(payload) { calls.push(payload); return events.promise } }
  const Component = view.plugin.__test.ConversationView
  await view.render(Component, { api, sessionId: 'session-a', initialSnapshot: snapshot('A', 'active') })
  await view.click(view.button('读取本地事件'))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sourceSessionId, 'session-a')
  assert.equal(calls[0].planId, 'plan-A')
  await view.render(Component, { api, sessionId: 'session-b', initialSnapshot: snapshot('B', 'active') })
  await act(async () => events.resolve({ events: [{ seq: 9, type: 'plan.updated', planId: 'plan-A', status: 'active' }], nextCursor: 10, latestSeq: 10, hasMore: false }))
  assert.match(view.container.textContent, /Owner B plan/)
  assert.doesNotMatch(view.container.textContent, /Owner A plan|plan\.updated/)
})

for (const guarded of [true, false]) {
  const clientSource = guarded ? source : source
    .replace('const isCurrent = () => alive && isCurrentSource()', 'const isCurrent = () => isCurrentSource()')
    .replaceAll('if (alive)', 'if (true)')

  test(guarded
    ? 'real React ignores a snapshot that resolves after the conversation unmounts'
    : 'real React detects conversation state updates after unmount when guards are removed', async t => {
    const view = setup(t, clientSource)
    const result = deferred()
    let calls = 0
    await view.render(view.plugin.__test.ConversationView, { api: { snapshot() { calls++; return result.promise } }, sessionId: 'session-a' })
    assert.equal(calls, 1)
    await view.unmount()
    await act(async () => result.resolve(snapshot('A')))
    assert.equal(view.container.childNodes.length, 0)
    if (guarded) assert.equal(view.postUnmountStateCalls, 0, 'conversation responses must not call state setters after cleanup')
    else assert.ok(view.postUnmountStateCalls > 0, 'positive control must detect unguarded conversation setters')
  })

  test(guarded
    ? 'real React ignores pending settings and lock responses after unmount'
    : 'real React detects settings state updates after unmount when guards are removed', async t => {
    const view = setup(t, clientSource)
    const settings = deferred()
    const lock = deferred()
    const calls = []
    await view.render(view.plugin.__test.SettingsView, { api: {
      getSettings() { calls.push('settings'); return settings.promise },
      settingsLock() { calls.push('lock'); return lock.promise },
    } })
    assert.deepEqual(calls, ['settings', 'lock'])
    await view.unmount()
    await act(async () => {
      settings.resolve({ settings: {}, providers: [], presets: [] })
      lock.resolve({ locked: false, reasonCode: 'unlocked', settingsRevision: 1 })
    })
    assert.equal(view.container.childNodes.length, 0)
    if (guarded) assert.equal(view.postUnmountStateCalls, 0, 'settings responses must not call state setters after cleanup')
    else assert.ok(view.postUnmountStateCalls > 0, 'positive control must detect unguarded settings setters')
  })
}
