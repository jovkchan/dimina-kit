/**
 * Project file access for MCP tools.
 *
 * Every path is project-root-relative and goes through the same sandbox the
 * editor's file IPC uses (`ipc/project-fs.ts`): lexical containment, then
 * `realpath` on both root and target, then a post-open re-check. A symlink
 * inside the project that points outside it is rejected rather than followed.
 *
 * The root is resolved per call from the CURRENT project, so a tool call can
 * never write into a project the user has already left.
 */

import path from 'node:path'
import {
  deleteWithin,
  readFileBufferWithin,
  readdirWithin,
  writeFileWithin,
  type ReaddirStatEntry,
} from '../../ipc/project-fs.js'

export interface McpProjectFsHost {
  /** Root of the project the user is working in; '' when none is open. */
  projectRoot(): string
}

export interface ProjectFileEntry {
  path: string
  isDirectory: boolean
  size?: number
}

/** Cap on a single read, so one huge file cannot flood the client. */
const MAX_READ_BYTES = 512 * 1024
/** Cap on a directory listing. */
const MAX_LIST_ENTRIES = 2000
/** Directories never worth walking for an AI client. */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.turbo', '.cache'])

function makeError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code?: string }
  err.code = code
  return err
}

function requireRoot(host: McpProjectFsHost): string {
  const root = host.projectRoot()
  if (!root) {
    throw makeError('ENOACTIVE', 'no project is open — open a project before using project files')
  }
  return root
}

/** Normalize a caller-supplied path to a project-relative posix path. */
export function normalizeProjectPath(input: string): string {
  const trimmed = (input ?? '').trim().replace(/\\/g, '/')
  if (trimmed.includes('\0')) throw makeError('EINVAL', 'path must not contain NUL bytes')
  const normalized = path.posix.normalize(trimmed === '' ? '.' : trimmed)
  if (normalized === '..' || normalized.startsWith('../')) {
    throw makeError('EACCES', `path escapes project root: ${input}`)
  }
  return normalized === '.' ? '' : normalized
}

export async function listProjectFiles(
  host: McpProjectFsHost,
  relDir: string,
  opts: { recursive?: boolean } = {},
): Promise<ProjectFileEntry[]> {
  const root = requireRoot(host)
  const start = normalizeProjectPath(relDir)
  const out: ProjectFileEntry[] = []
  const queue: string[] = [start]
  while (queue.length > 0 && out.length < MAX_LIST_ENTRIES) {
    const dir = queue.shift()!
    let entries: ReaddirStatEntry[]
    try {
      entries = await readdirWithin(root, dir)
    } catch (err) {
      if (out.length === 0) throw err
      continue
    }
    for (const entry of entries) {
      if (out.length >= MAX_LIST_ENTRIES) break
      // Dependency/VCS/build directories are noise for an AI client: they are
      // neither listed nor walked, so a recursive listing cannot flood the
      // response with thousands of vendored files.
      if (entry.isDirectory && SKIP_DIRS.has(entry.name)) continue
      const childRel = dir ? `${dir}/${entry.name}` : entry.name
      out.push({
        path: childRel,
        isDirectory: entry.isDirectory,
        ...(entry.size === undefined ? {} : { size: entry.size }),
      })
      if (opts.recursive && entry.isDirectory) {
        queue.push(childRel)
      }
    }
  }
  return out
}

export async function readProjectFile(host: McpProjectFsHost, relPath: string): Promise<string> {
  const root = requireRoot(host)
  const rel = normalizeProjectPath(relPath)
  if (!rel) throw makeError('EINVAL', 'path must name a file')
  const buffer = await readFileBufferWithin(root, rel)
  if (buffer.byteLength > MAX_READ_BYTES) {
    throw makeError('EFBIG', `file is larger than ${MAX_READ_BYTES} bytes: ${rel}`)
  }
  return buffer.toString('utf8')
}

export async function writeProjectFile(
  host: McpProjectFsHost,
  relPath: string,
  content: string,
): Promise<void> {
  const root = requireRoot(host)
  const rel = normalizeProjectPath(relPath)
  if (!rel) throw makeError('EINVAL', 'path must name a file')
  await writeFileWithin(root, rel, Buffer.from(content, 'utf8'))
}

export async function deleteProjectPath(host: McpProjectFsHost, relPath: string): Promise<void> {
  const root = requireRoot(host)
  const rel = normalizeProjectPath(relPath)
  // Deleting the project root itself is never a tool operation.
  if (!rel) throw makeError('EINVAL', 'refusing to delete the project root')
  await deleteWithin(root, rel)
}
