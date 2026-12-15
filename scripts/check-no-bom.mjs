/**
 * Reject a UTF-8 BOM in tracked text files.
 *
 * A BOM is invisible in most editors but breaks tools that parse the file
 * strictly: `pnpm` reports "Invalid package.json" for a BOM-prefixed
 * package.json, and Node's `JSON.parse` throws on the leading U+FEFF. It gets
 * introduced by editors and scripts that default to "UTF-8 with BOM" on
 * Windows, so a check is cheaper than debugging the symptom again.
 *
 * Usage:
 *   node scripts/check-no-bom.mjs            # scan the repo
 *   node scripts/check-no-bom.mjs --staged   # scan staged files only (pre-commit)
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

const BOM = Buffer.from([0xef, 0xbb, 0xbf])

/** Extensions worth checking: text formats a BOM can break or pollute. */
const TEXT_EXTENSIONS = new Set([
  '.json', '.jsonc', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.yml', '.yaml', '.md', '.css', '.html', '.xml', '.svg', '.txt',
])

/** Directories never worth walking. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'release', 'coverage',
  '.turbo', 'test-results', 'out',
])

function hasBom(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const head = Buffer.alloc(3)
    const read = fs.readSync(fd, head, 0, 3, 0)
    return read === 3 && head.equals(BOM)
  } catch {
    return false
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

function stagedFiles() {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  return out.split('\n').map((s) => s.trim()).filter(Boolean)
}

function walk(dir, acc) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return acc
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(path.join(dir, entry.name), acc)
    } else if (entry.isFile()) {
      if (TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        acc.push(path.join(dir, entry.name))
      }
    }
  }
  return acc
}

const staged = process.argv.includes('--staged')
const files = staged
  ? stagedFiles()
      .map((rel) => path.join(repoRoot, rel))
      .filter((abs) => TEXT_EXTENSIONS.has(path.extname(abs).toLowerCase()))
  : walk(repoRoot, [])

const offenders = files.filter(hasBom)

if (offenders.length > 0) {
  console.error('[check-no-bom] these files start with a UTF-8 BOM:')
  for (const file of offenders) {
    console.error(`  ${path.relative(repoRoot, file)}`)
  }
  console.error('\nRemove the BOM (save as "UTF-8", not "UTF-8 with BOM").')
  process.exit(1)
}

console.log(`[check-no-bom] ok (${files.length} files)`)
