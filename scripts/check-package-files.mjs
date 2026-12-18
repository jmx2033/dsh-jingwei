import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const listedFiles = Array.isArray(manifest.files) ? manifest.files.map(value => String(value).replaceAll('\\', '/').replace(/^\.\//, '')) : []
const requiredFiles = [
  'index.js', 'client.js', 'client.css', 'cordis.patch.yml',
  'README.md', 'CHANGELOG.md', 'LICENSE',
  'scripts/demo.mjs', 'scripts/check-package-files.mjs',
]
const failures = []
const checked = new Set()
const pending = [...requiredFiles]

function isListed(file) {
  return listedFiles.some(entry => entry === file || file.startsWith(`${entry.replace(/\/$/, '')}/`))
}

function resolveImport(fromFile, specifier) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier))
  const candidates = path.posix.extname(base)
    ? [base]
    : [base, `${base}.js`, `${base}.mjs`, `${base}/index.js`, `${base}/index.mjs`]
  return candidates.find(candidate => {
    const absolute = path.resolve(root, candidate)
    return absolute.startsWith(`${root}${path.sep}`) && candidateExists(absolute)
  })
}

function candidateExists(absolute) {
  return existsSync(absolute)
}

for (const file of listedFiles) {
  const absolute = path.resolve(root, file)
  if (!candidateExists(absolute)) failures.push(`package.json lists missing path: ${file}`)
}

while (pending.length) {
  const file = pending.pop()
  if (checked.has(file)) continue
  checked.add(file)
  const absolute = path.resolve(root, file)
  if (!absolute.startsWith(`${root}${path.sep}`) || !candidateExists(absolute)) {
    failures.push(`required or imported file is missing: ${file}`)
    continue
  }
  if (!isListed(file)) failures.push(`package.json files does not include: ${file}`)
  if (!/\.(?:js|mjs|cjs)$/.test(file)) continue
  const source = await readFile(absolute, 'utf8')
  const specifiers = new Set()
  for (const match of source.matchAll(/\b(?:import|export)\s+(?:[^'"]+?\sfrom\s+)?['"](\.{1,2}\/[^'"]+)['"]/g)) specifiers.add(match[1])
  for (const match of source.matchAll(/\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) specifiers.add(match[1])
  for (const specifier of specifiers) {
    const imported = resolveImport(file, specifier)
    if (!imported) failures.push(`${file} imports missing local module: ${specifier}`)
    else pending.push(imported)
  }
}

if (failures.length) {
  process.stderr.write(`${failures.map(item => `- ${item}`).join('\n')}\n`)
  process.exitCode = 1
} else {
  process.stdout.write(`Package file check passed: ${checked.size} reachable files are included; ${listedFiles.length} manifest entries exist.\n`)
}
