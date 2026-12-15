/**
 * SKILLS: Markdown guidance files the AI client reads before working on a
 * project.
 *
 * Three layers, resolved by name with the later layer winning:
 *   1. `builtin` — shipped with the app (read-only), the base development
 *      standards and mini-program style rules that keep the model on track
 *   2. `user`    — `<userData>/skills`, the developer's own reusable skills
 *   3. `project` — `<projectRoot>/SKILLS`, per-project overrides
 *
 * A skill is a `.md` file; its name is the project-relative path without the
 * extension (`style/rules.md` → `style/rules`). Only Markdown is read, and
 * every path is resolved through `realpath` and re-checked against its layer
 * root, so a symlink inside a skills directory cannot read outside it.
 *
 * The project layer is resolved per call from the CURRENT project root — never
 * from `process.cwd()`, which differs per AI client and per launch.
 */

import fs from 'node:fs/promises'
import path from 'node:path'

export type SkillSource = 'builtin' | 'user' | 'project'

/**
 * Skills the AI must read before touching the project.
 *
 * `host-bridge` documents the Android host's `HostModule` bridge — login token,
 * current user, server environment, native dialogs, QR, signature and data
 * push. Getting those wrong silently breaks the app on device, so the client is
 * told to read it first rather than discover it by trial.
 */
export const REQUIRED_SKILLS: readonly string[] = ['host-bridge']

export interface SkillEntry {
  name: string
  description: string
  source: SkillSource
  /** Absolute path of the file that won the name. */
  path: string
  /** True when the AI must read this skill before editing the project. */
  required?: boolean
}

export interface McpSkillsHost {
  /** Root of the project the user is working in; '' when none is open. */
  projectRoot(): string
  /** Directory holding the developer's own skills. */
  userDir(): string
  /** Directory holding the skills shipped with the app. */
  builtinDir(): string
}

/** Cap on how much of a skill is read to derive its description. */
const DESCRIPTION_SCAN_BYTES = 4096
/** Cap on a single skill body, so one huge file cannot flood the client. */
const MAX_SKILL_BYTES = 256 * 1024
const MAX_SKILLS = 200

function makeError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code?: string }
  err.code = code
  return err
}

function isWithin(parent: string, child: string): boolean {
  if (child === parent) return true
  const rel = path.relative(parent, child)
  return rel.length > 0 && !rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)
}

/**
 * Resolve `target` and require it to stay inside `root` after symlinks are
 * followed. A missing root is not an error — that layer simply has no skills.
 */
async function resolveWithin(root: string, target: string): Promise<string | null> {
  if (!root) return null
  let realRoot: string
  try {
    realRoot = await fs.realpath(root)
  } catch {
    return null
  }
  let realTarget: string
  try {
    realTarget = await fs.realpath(target)
  } catch {
    return null
  }
  if (!isWithin(realRoot, realTarget)) {
    throw makeError('EACCES', `skill path escapes its skills directory: ${target}`)
  }
  return realTarget
}

/** Normalize a skill name to the posix-relative form used as its identity. */
export function normalizeSkillName(name: string): string {
  const trimmed = name.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  const withoutExt = trimmed.toLowerCase().endsWith('.md') ? trimmed.slice(0, -3) : trimmed
  const normalized = path.posix.normalize(withoutExt)
  if (!normalized || normalized === '.' || normalized.startsWith('../') || normalized === '..') {
    throw makeError('EINVAL', `invalid skill name: ${name}`)
  }
  return normalized
}

/** First heading (or first non-empty line) of a skill, used as its summary. */
function deriveDescription(content: string): string {
  const lines = content.split(/\r?\n/)
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line.trim())
    if (heading?.[1]) return heading[1].trim().slice(0, 200)
  }
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed && !trimmed.startsWith('---')) return trimmed.slice(0, 200)
  }
  return ''
}

async function readDescription(file: string): Promise<string> {
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(DESCRIPTION_SCAN_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, DESCRIPTION_SCAN_BYTES, 0)
    return deriveDescription(buffer.subarray(0, bytesRead).toString('utf8'))
  } finally {
    await handle.close()
  }
}

/** Every `.md` file under `root`, as posix-relative paths. */
async function walkMarkdown(root: string): Promise<string[]> {
  const out: string[] = []
  const queue: string[] = ['']
  while (queue.length > 0 && out.length < MAX_SKILLS) {
    const rel = queue.shift()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(path.join(root, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (out.length >= MAX_SKILLS) break
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        // Hidden and dependency directories are never skill sources.
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        queue.push(childRel)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        out.push(childRel)
      }
    }
  }
  return out.sort()
}

interface Layer {
  source: SkillSource
  root: string
}

function layers(host: McpSkillsHost): Layer[] {
  return [
    { source: 'builtin', root: host.builtinDir() },
    { source: 'user', root: host.userDir() },
    { source: 'project', root: host.projectRoot() ? path.join(host.projectRoot(), 'SKILLS') : '' },
  ]
}

/**
 * Every visible skill, one entry per name. Later layers override earlier ones,
 * so a project skill shadows a user skill of the same name, which shadows the
 * built-in one.
 */
export async function listSkills(host: McpSkillsHost): Promise<SkillEntry[]> {
  const byName = new Map<string, SkillEntry>()
  for (const layer of layers(host)) {
    if (!layer.root) continue
    let realRoot: string
    try {
      realRoot = await fs.realpath(layer.root)
    } catch {
      continue
    }
    for (const rel of await walkMarkdown(realRoot)) {
      const file = path.join(realRoot, rel)
      const safe = await resolveWithin(realRoot, file)
      if (!safe) continue
      const name = rel.slice(0, -3)
      byName.set(name, {
        name,
        description: await readDescription(safe),
        source: layer.source,
        path: safe,
        ...(REQUIRED_SKILLS.includes(name) ? { required: true } : {}),
      })
    }
  }
  // Required skills first, so a client that reads the list top-down sees them
  // before anything optional.
  return [...byName.values()].sort((a, b) => {
    if (!!a.required !== !!b.required) return a.required ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}

/**
 * Read one skill by name, preferring the most specific layer. Returns the
 * winning layer so the client can tell a project override from the built-in
 * default it replaced.
 */
export async function readSkill(
  host: McpSkillsHost,
  rawName: string,
): Promise<{ name: string; source: SkillSource; path: string; content: string; required?: boolean }> {
  const name = normalizeSkillName(rawName)
  const ordered = layers(host).reverse()
  for (const layer of ordered) {
    if (!layer.root) continue
    const candidate = path.join(layer.root, `${name}.md`)
    const safe = await resolveWithin(layer.root, candidate)
    if (!safe) continue
    const stat = await fs.stat(safe)
    if (!stat.isFile()) continue
    if (stat.size > MAX_SKILL_BYTES) {
      throw makeError('EFBIG', `skill ${name} is larger than ${MAX_SKILL_BYTES} bytes`)
    }
    return {
      name,
      source: layer.source,
      path: safe,
      content: await fs.readFile(safe, 'utf8'),
      ...(REQUIRED_SKILLS.includes(name) ? { required: true } : {}),
    }
  }
  throw makeError('ENOENT', `no skill named "${name}"`)
}
