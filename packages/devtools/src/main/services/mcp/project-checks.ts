/**
 * Project checks: structural validation of a mini-program project.
 *
 * This is deliberately NOT a generic shell runner. The rules below are the
 * ones a mini-program must satisfy to compile and run, and each one is
 * derived from the project's own manifests — no hardcoded paths, no fixed
 * page names.
 *
 * Checks:
 *   - `app.json` parses and declares at least one page
 *   - every declared page has its `.js`/`.ts` and `.wxml` file
 *   - `entryPagePath` (when present) is one of the declared pages
 *   - `usingComponents` entries resolve to an existing component
 *   - `project.config.json` declares an `appid`
 *
 * Every finding carries a stable `code` so a client can act on it without
 * parsing prose, and a `path` relative to the project root.
 */

import fs from 'node:fs/promises'
import path from 'node:path'

export interface McpCheckHost {
  /** Root of the project the user is working in; '' when none is open. */
  projectRoot(): string
}

export type CheckSeverity = 'error' | 'warning'

export interface CheckFinding {
  code: string
  severity: CheckSeverity
  message: string
  /** Project-relative path the finding is about; '' for project-wide findings. */
  path: string
}

export interface CheckReport {
  ok: boolean
  errors: number
  warnings: number
  findings: CheckFinding[]
}

/** Page script extensions a mini-program may use. */
const SCRIPT_EXTS = ['.js', '.ts']
/** Cap on how many component manifests are inspected, so a huge project stays fast. */
const MAX_COMPONENT_SCANS = 500

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, 'utf8'))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Resolve a page/component path to a project-relative posix path. */
function toRel(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join('/')
}

/**
 * A page needs a script and a template. The script may be `.js` or `.ts`;
 * the template is always `.wxml`.
 */
async function checkPage(root: string, page: string): Promise<CheckFinding[]> {
  const findings: CheckFinding[] = []
  const base = path.join(root, page)
  const hasScript = (await Promise.all(SCRIPT_EXTS.map((ext) => exists(base + ext)))).some(Boolean)
  if (!hasScript) {
    findings.push({
      code: 'page-missing-script',
      severity: 'error',
      message: `page "${page}" has no ${SCRIPT_EXTS.join(' or ')} file`,
      path: `${page}.js`,
    })
  }
  if (!(await exists(`${base}.wxml`))) {
    findings.push({
      code: 'page-missing-template',
      severity: 'error',
      message: `page "${page}" has no .wxml file`,
      path: `${page}.wxml`,
    })
  }
  return findings
}

/**
 * `usingComponents` values are either a project-relative path or an npm
 * package reference. Only the former can be verified locally; a bare package
 * name is skipped rather than reported as missing.
 */
async function checkComponents(
  root: string,
  ownerRel: string,
  usingComponents: Record<string, unknown>,
): Promise<CheckFinding[]> {
  const findings: CheckFinding[] = []
  for (const [name, target] of Object.entries(usingComponents)) {
    if (typeof target !== 'string' || target.trim() === '') continue
    const ref = target.trim()
    if (!ref.startsWith('/') && !ref.startsWith('.')) continue
    const abs = ref.startsWith('/')
      ? path.join(root, ref.slice(1))
      : path.resolve(path.dirname(path.join(root, ownerRel)), ref)
    const rel = toRel(root, abs)
    if (rel.startsWith('..')) {
      findings.push({
        code: 'component-outside-project',
        severity: 'error',
        message: `component "${name}" in ${ownerRel} points outside the project: ${ref}`,
        path: ownerRel,
      })
      continue
    }
    const hasManifest = (await Promise.all(['.json', '.js', '.ts'].map((ext) => exists(abs + ext))))
      .some(Boolean)
    if (!hasManifest) {
      findings.push({
        code: 'component-missing',
        severity: 'error',
        message: `component "${name}" in ${ownerRel} does not resolve: ${ref}`,
        path: rel,
      })
    }
  }
  return findings
}

/** Every `.json` manifest under the project that may declare components. */
async function collectManifests(root: string): Promise<string[]> {
  const out: string[] = []
  const queue: string[] = ['']
  while (queue.length > 0 && out.length < MAX_COMPONENT_SCANS) {
    const rel = queue.shift()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(path.join(root, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (out.length >= MAX_COMPONENT_SCANS) break
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        queue.push(childRel)
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        out.push(childRel)
      }
    }
  }
  return out
}

export async function checkProject(host: McpCheckHost): Promise<CheckReport> {
  const root = host.projectRoot()
  if (!root) throw new Error('no project is open — open a project before running checks')

  const findings: CheckFinding[] = []

  // ── app.json ──────────────────────────────────────────────────────────
  const appJsonPath = path.join(root, 'app.json')
  let pages: string[] = []
  let entryPagePath = ''
  if (!(await exists(appJsonPath))) {
    findings.push({
      code: 'missing-app-json',
      severity: 'error',
      message: 'app.json is missing — this is not a mini-program project root',
      path: 'app.json',
    })
  } else {
    try {
      const appJson = await readJson(appJsonPath)
      if (!isRecord(appJson)) throw new Error('app.json is not an object')
      const declared = appJson.pages
      if (!Array.isArray(declared) || declared.length === 0) {
        findings.push({
          code: 'no-pages',
          severity: 'error',
          message: 'app.json declares no pages',
          path: 'app.json',
        })
      } else {
        pages = declared.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
        if (pages.length !== declared.length) {
          findings.push({
            code: 'invalid-page-entry',
            severity: 'error',
            message: 'app.json pages contains a non-string or empty entry',
            path: 'app.json',
          })
        }
      }
      if (typeof appJson.entryPagePath === 'string') entryPagePath = appJson.entryPagePath
    } catch (err) {
      findings.push({
        code: 'invalid-app-json',
        severity: 'error',
        message: `app.json cannot be parsed: ${err instanceof Error ? err.message : String(err)}`,
        path: 'app.json',
      })
    }
  }

  // ── pages ─────────────────────────────────────────────────────────────
  for (const page of pages) {
    findings.push(...await checkPage(root, page))
  }

  if (entryPagePath && pages.length > 0 && !pages.includes(entryPagePath)) {
    findings.push({
      code: 'entry-page-not-declared',
      severity: 'error',
      message: `entryPagePath "${entryPagePath}" is not one of the declared pages`,
      path: 'app.json',
    })
  }

  // ── components ────────────────────────────────────────────────────────
  for (const manifestRel of await collectManifests(root)) {
    let manifest: unknown
    try {
      manifest = await readJson(path.join(root, manifestRel))
    } catch {
      // A malformed manifest is reported by the compiler; a check that also
      // failed on it would just duplicate that error.
      continue
    }
    if (!isRecord(manifest) || !isRecord(manifest.usingComponents)) continue
    findings.push(...await checkComponents(root, manifestRel, manifest.usingComponents))
  }

  // ── project.config.json ───────────────────────────────────────────────
  const projectConfigPath = path.join(root, 'project.config.json')
  if (!(await exists(projectConfigPath))) {
    findings.push({
      code: 'missing-project-config',
      severity: 'warning',
      message: 'project.config.json is missing — the project has no appid and cannot be uploaded',
      path: 'project.config.json',
    })
  } else {
    try {
      const config = await readJson(projectConfigPath)
      const appid = isRecord(config) ? config.appid : undefined
      if (typeof appid !== 'string' || appid.trim() === '') {
        findings.push({
          code: 'missing-appid',
          severity: 'warning',
          message: 'project.config.json has no appid — upload and publish are unavailable',
          path: 'project.config.json',
        })
      }
    } catch (err) {
      findings.push({
        code: 'invalid-project-config',
        severity: 'error',
        message: `project.config.json cannot be parsed: ${err instanceof Error ? err.message : String(err)}`,
        path: 'project.config.json',
      })
    }
  }

  const errors = findings.filter((f) => f.severity === 'error').length
  return {
    ok: errors === 0,
    errors,
    warnings: findings.length - errors,
    findings,
  }
}
