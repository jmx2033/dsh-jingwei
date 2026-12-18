import { registerRpc } from './rpc.js'
import { createJingweiRuntime } from './runtime.js'
import { registerTools } from './tools.js'

export const name = 'dsh-jingwei'
export const version = '0.1.0'
export const inject = ['tools', 'connection', 'sessionCollab']

function trackRegistration(api, method, disposers) {
  if (!api || typeof api[method] !== 'function') return api
  return new Proxy(api, {
    get(target, key, receiver) {
      if (key !== method) return Reflect.get(target, key, receiver)
      const register = Reflect.get(target, key, target)
      return (...args) => {
        const unregister = Reflect.apply(register, target, args)
        if (typeof unregister !== 'function') return unregister
        let result
        const dispose = () => {
          if (!result) {
            try { result = Promise.resolve(unregister()) } catch (error) { result = Promise.reject(error) }
          }
          return result
        }
        disposers.push(dispose)
        return dispose
      }
    },
  })
}

function registrationContext(ctx, toolDisposers, rpcDisposers) {
  const tools = trackRegistration(ctx.tools, 'register', toolDisposers)
  const connection = ctx.connection
  const fetch = trackRegistration(connection?.fetch, 'register', rpcDisposers)
  const trackedConnection = connection && new Proxy(connection, {
    get(target, key, receiver) {
      return key === 'fetch' ? fetch : Reflect.get(target, key, receiver)
    },
  })
  return new Proxy(ctx, {
    get(target, key, receiver) {
      if (key === 'tools') return tools
      if (key === 'connection') return trackedConnection
      return Reflect.get(target, key, receiver)
    },
  })
}

async function disposeRegistered(disposers) {
  let failure
  for (const dispose of disposers.splice(0).reverse()) {
    try { await dispose() } catch (error) { failure ??= error }
  }
  if (failure) throw failure
}

export function apply(ctx, config = {}) {
  if (!ctx || typeof ctx !== 'object') throw new TypeError('DSH plugin context is required')

  const runtime = createJingweiRuntime(ctx, config)
  const ready = runtime.ready
  void Promise.resolve(ready).catch(error => {
    try { ctx.logger?.error(`[dsh-jingwei] runtime initialization failed: ${error?.message ?? error}`) } catch {}
  })

  const toolDisposers = []
  const rpcDisposers = []
  let disposeTools
  let disposePromise
  const dispose = () => {
    if (disposePromise) return disposePromise
    let runtimeDisposal
    try { runtimeDisposal = Promise.resolve(runtime.dispose()) } catch (error) { runtimeDisposal = Promise.reject(error) }
    disposePromise = (async () => {
      await Promise.resolve(ready).catch(() => {})
      let failure
      try { await disposeTools?.() } catch (error) { failure ??= error }
      try { await disposeRegistered(toolDisposers) } catch (error) { failure ??= error }
      try { await disposeRegistered(rpcDisposers) } catch (error) { failure ??= error }
      try { await runtimeDisposal } catch (error) { failure ??= error }
      if (failure) throw failure
    })()
    return disposePromise
  }

  try {
    const registerCtx = registrationContext(ctx, toolDisposers, rpcDisposers)
    disposeTools = registerTools(registerCtx, runtime)
    registerRpc(registerCtx, runtime, ready)
    ctx.effect?.(() => dispose)
  } catch (error) {
    void dispose().catch(cleanupError => {
      try { ctx.logger?.error(`[dsh-jingwei] registration cleanup failed: ${cleanupError?.message ?? cleanupError}`) } catch {}
    })
    throw error
  }

  return { runtime, ready, dispose }
}
