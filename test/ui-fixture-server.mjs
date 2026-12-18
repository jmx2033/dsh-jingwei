import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.JW_FIXTURE_PORT || 41779)
const files = new Map([
  ['/', ['test/ui-fixture.html', 'text/html; charset=utf-8']],
  ['/client.js', ['client.js', 'text/javascript; charset=utf-8']],
  ['/client.css', ['client.css', 'text/css; charset=utf-8']],
])

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('JW_FIXTURE_PORT must be a valid TCP port')

export function createFixtureServer() {
  return createServer(async (request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end()
      return
    }
    const entry = files.get(new URL(request.url || '/', 'http://127.0.0.1').pathname)
    if (!entry) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found')
      return
    }
    try {
      const body = await readFile(path.join(root, entry[0]))
      response.writeHead(200, {
        'Content-Type': entry[1],
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src data:; base-uri 'none'; form-action 'none'",
      })
      response.end(body)
    } catch {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Fixture file unavailable')
    }
  })
}

const directEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (directEntry && !process.env.NODE_TEST_CONTEXT) {
  const server = createFixtureServer()
  server.listen(port, '127.0.0.1', () => {
    console.log(`Jingwei UI fixture: http://127.0.0.1:${port}/?state=plan`)
    console.log('Routes: /, /client.js, /client.css; local read-only samples only.')
  })
}
