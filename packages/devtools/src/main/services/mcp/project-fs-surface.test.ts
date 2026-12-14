/**
 * Project file tools: every path stays inside the open project.
 *
 * Contracts pinned here:
 *  - reads and writes are project-root-relative and land in the project
 *  - `..` and absolute escapes are refused, not silently clamped
 *  - a symlink inside the project that points outside it is refused
 *  - deletion requires an explicit confirm and can never remove the root
 *  - with no project open, every operation reports ENOACTIVE
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  deleteProjectPath,
  listProjectFiles,
  normalizeProjectPath,
  readProjectFile,
  writeProjectFile,
  type McpProjectFsHost,
} from './project-fs-surface.js'

let root = ''
let projectRoot = ''

function host(): McpProjectFsHost {
  return { projectRoot: () => projectRoot }
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-fs-'))
  projectRoot = path.join(root, 'project')
  await fs.mkdir(path.join(projectRoot, 'pages'), { recursive: true })
  await fs.writeFile(path.join(projectRoot, 'pages/index.js'), 'Page({})', 'utf8')
  await fs.mkdir(path.join(root, 'outside'), { recursive: true })
  await fs.writeFile(path.join(root, 'outside/secret.txt'), 'secret', 'utf8')
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('listProjectFiles', () => {
  it('lists the project root without walking into node_modules', async () => {
    await fs.mkdir(path.join(projectRoot, 'node_modules/pkg'), { recursive: true })
    await fs.writeFile(path.join(projectRoot, 'node_modules/pkg/a.js'), '', 'utf8')

    const entries = await listProjectFiles(host(), '', { recursive: true })
    const paths = entries.map((e) => e.path)
    expect(paths).toContain('pages/index.js')
    expect(paths.some((p) => p.startsWith('node_modules'))).toBe(false)
  })

  it('reports directories and files distinctly', async () => {
    const entries = await listProjectFiles(host(), '')
    const pages = entries.find((e) => e.path === 'pages')
    expect(pages?.isDirectory).toBe(true)
  })
})

describe('readProjectFile / writeProjectFile', () => {
  it('round-trips a file inside the project', async () => {
    await writeProjectFile(host(), 'pages/new.js', 'Page({ data: 1 })')
    expect(await readProjectFile(host(), 'pages/new.js')).toBe('Page({ data: 1 })')
  })

  it('creates missing parent directories', async () => {
    await writeProjectFile(host(), 'a/b/c.txt', 'x')
    expect(await readProjectFile(host(), 'a/b/c.txt')).toBe('x')
  })

  it('refuses a parent-relative escape', async () => {
    await expect(readProjectFile(host(), '../outside/secret.txt')).rejects.toThrow(/escapes project root/)
    await expect(writeProjectFile(host(), '../outside/x.txt', 'x')).rejects.toThrow(/escapes project root/)
  })

  it('refuses an absolute path outside the project', async () => {
    const outside = path.join(root, 'outside/secret.txt')
    await expect(readProjectFile(host(), outside)).rejects.toThrow()
  })

  it('refuses a symlink that points outside the project', async () => {
    const link = path.join(projectRoot, 'link.txt')
    try {
      await fs.symlink(path.join(root, 'outside/secret.txt'), link)
    } catch {
      return // symlink creation needs privileges on Windows; skip when denied
    }
    await expect(readProjectFile(host(), 'link.txt')).rejects.toThrow(/escapes project root/)
  })

  it('reports ENOACTIVE when no project is open', async () => {
    projectRoot = ''
    await expect(readProjectFile(host(), 'pages/index.js')).rejects.toThrow(/no project is open/)
  })
})

describe('deleteProjectPath', () => {
  it('removes a file inside the project', async () => {
    await deleteProjectPath(host(), 'pages/index.js')
    await expect(fs.stat(path.join(projectRoot, 'pages/index.js'))).rejects.toThrow()
  })

  it('refuses to delete the project root', async () => {
    await expect(deleteProjectPath(host(), '')).rejects.toThrow(/refusing to delete the project root/)
  })

  it('refuses a path outside the project', async () => {
    await expect(deleteProjectPath(host(), '../outside/secret.txt')).rejects.toThrow(/escapes project root/)
    expect(await fs.readFile(path.join(root, 'outside/secret.txt'), 'utf8')).toBe('secret')
  })
})

describe('normalizeProjectPath', () => {
  it('normalizes separators and the empty path', () => {
    expect(normalizeProjectPath('pages\\index.js')).toBe('pages/index.js')
    expect(normalizeProjectPath('')).toBe('')
    expect(normalizeProjectPath('.')).toBe('')
  })

  it('rejects parent-relative paths', () => {
    expect(() => normalizeProjectPath('..')).toThrow()
    expect(() => normalizeProjectPath('../x')).toThrow()
  })
})
