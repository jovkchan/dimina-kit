/**
 * Project checks: findings must be actionable and must not invent problems.
 *
 * Contracts pinned here:
 *  - a well-formed project reports ok with no findings
 *  - a page without a script or template is an error naming that page
 *  - an entryPagePath that is not declared is an error
 *  - a `usingComponents` reference that does not resolve is an error, while a
 *    bare npm package name is skipped (it cannot be verified locally)
 *  - a missing appid is a warning, not an error: the project still compiles
 *  - a malformed app.json is reported once, not as a cascade of page errors
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkProject, type McpCheckHost } from './project-checks.js'

let root = ''
let projectRoot = ''

function host(): McpCheckHost {
  return { projectRoot: () => projectRoot }
}

async function write(rel: string, content: string): Promise<void> {
  const file = path.join(projectRoot, rel)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content, 'utf8')
}

async function writeJson(rel: string, value: unknown): Promise<void> {
  await write(rel, JSON.stringify(value, null, 2))
}

/** A minimal project that passes every check. */
async function writeHealthyProject(): Promise<void> {
  await writeJson('app.json', { pages: ['pages/index/index'] })
  await write('pages/index/index.js', 'Page({})')
  await write('pages/index/index.wxml', '<view />')
  await writeJson('project.config.json', { appid: 'wx123' })
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-checks-'))
  projectRoot = path.join(root, 'project')
  await fs.mkdir(projectRoot, { recursive: true })
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('checkProject', () => {
  it('reports a healthy project as ok with no findings', async () => {
    await writeHealthyProject()
    const report = await checkProject(host())
    expect(report).toMatchObject({ ok: true, errors: 0, warnings: 0, findings: [] })
  })

  it('reports a page without a script', async () => {
    await writeHealthyProject()
    await fs.rm(path.join(projectRoot, 'pages/index/index.js'))
    const report = await checkProject(host())
    expect(report.ok).toBe(false)
    expect(report.findings).toContainEqual(expect.objectContaining({
      code: 'page-missing-script',
      severity: 'error',
      path: 'pages/index/index.js',
    }))
  })

  it('accepts a TypeScript page script', async () => {
    await writeHealthyProject()
    await fs.rm(path.join(projectRoot, 'pages/index/index.js'))
    await write('pages/index/index.ts', 'Page({})')
    const report = await checkProject(host())
    expect(report.ok).toBe(true)
  })

  it('reports a page without a template', async () => {
    await writeHealthyProject()
    await fs.rm(path.join(projectRoot, 'pages/index/index.wxml'))
    const report = await checkProject(host())
    expect(report.findings).toContainEqual(expect.objectContaining({
      code: 'page-missing-template',
      path: 'pages/index/index.wxml',
    }))
  })

  it('reports an entryPagePath that is not declared', async () => {
    await writeHealthyProject()
    await writeJson('app.json', { pages: ['pages/index/index'], entryPagePath: 'pages/other/other' })
    const report = await checkProject(host())
    expect(report.findings).toContainEqual(expect.objectContaining({
      code: 'entry-page-not-declared',
      severity: 'error',
    }))
  })

  it('reports app.json with no pages', async () => {
    await writeHealthyProject()
    await writeJson('app.json', { pages: [] })
    const report = await checkProject(host())
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'no-pages' }))
  })

  it('reports a malformed app.json once instead of cascading', async () => {
    await writeHealthyProject()
    await write('app.json', '{ not json')
    const report = await checkProject(host())
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]).toMatchObject({ code: 'invalid-app-json', severity: 'error' })
  })

  it('reports a missing app.json', async () => {
    await writeJson('project.config.json', { appid: 'wx123' })
    const report = await checkProject(host())
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'missing-app-json' }))
  })

  it('reports a component reference that does not resolve', async () => {
    await writeHealthyProject()
    await writeJson('pages/index/index.json', {
      usingComponents: { card: '/components/card/card' },
    })
    const report = await checkProject(host())
    expect(report.findings).toContainEqual(expect.objectContaining({
      code: 'component-missing',
      severity: 'error',
      path: 'components/card/card',
    }))
  })

  it('accepts a component reference that resolves', async () => {
    await writeHealthyProject()
    await writeJson('pages/index/index.json', {
      usingComponents: { card: '/components/card/card' },
    })
    await write('components/card/card.js', 'Component({})')
    const report = await checkProject(host())
    expect(report.ok).toBe(true)
  })

  it('skips a bare npm package component reference', async () => {
    await writeHealthyProject()
    await writeJson('pages/index/index.json', {
      usingComponents: { lib: 'some-npm-lib' },
    })
    const report = await checkProject(host())
    expect(report.ok).toBe(true)
  })

  it('reports a component reference that escapes the project', async () => {
    await writeHealthyProject()
    await writeJson('pages/index/index.json', {
      usingComponents: { out: '../../../outside/comp' },
    })
    const report = await checkProject(host())
    expect(report.findings).toContainEqual(expect.objectContaining({
      code: 'component-outside-project',
    }))
  })

  it('treats a missing appid as a warning, not an error', async () => {
    await writeHealthyProject()
    await writeJson('project.config.json', {})
    const report = await checkProject(host())
    expect(report.ok).toBe(true)
    expect(report.warnings).toBe(1)
    expect(report.findings).toContainEqual(expect.objectContaining({
      code: 'missing-appid',
      severity: 'warning',
    }))
  })

  it('reports a missing project.config.json as a warning', async () => {
    await writeHealthyProject()
    await fs.rm(path.join(projectRoot, 'project.config.json'))
    const report = await checkProject(host())
    expect(report.findings).toContainEqual(expect.objectContaining({
      code: 'missing-project-config',
      severity: 'warning',
    }))
  })

  it('reports that no project is open instead of checking an unrelated directory', async () => {
    projectRoot = ''
    await expect(checkProject(host())).rejects.toThrow(/no project is open/)
  })
})
