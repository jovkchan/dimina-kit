/**
 * Git tools: read-only inspection is free, history/remote writes need confirm.
 *
 * Contracts pinned here:
 *  - `git_status` / `git_diff` / `git_log` never require confirmation
 *  - `git_commit` and `git_push` refuse without `confirm: true`, and the
 *    refusal happens BEFORE any git command runs
 *  - a git failure surfaces as isError with git's own message
 *  - with no project open, every tool reports that instead of running git in
 *    an unrelated directory
 */
import { describe, expect, it, vi } from 'vitest'
import { registerGitTools, type McpGitHost } from './git-tools.js'

const git = vi.hoisted(() => ({
  gitStatus: vi.fn(),
  gitDiff: vi.fn(),
  gitLog: vi.fn(),
  gitStage: vi.fn(),
  gitCommit: vi.fn(),
  gitPushOrigin: vi.fn(),
}))

vi.mock('../../git/index.js', () => ({
  gitStatus: git.gitStatus,
  gitDiff: git.gitDiff,
  gitLog: git.gitLog,
  gitStage: git.gitStage,
  gitCommit: git.gitCommit,
}))

vi.mock('../../git/ops.js', () => ({
  gitPushOrigin: git.gitPushOrigin,
}))

interface ToolResult {
  content: { type: string; text: string }[]
  isError?: boolean
}
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>

function captureTools(host: McpGitHost) {
  const handlers = new Map<string, ToolHandler>()
  const server = {
    tool(name: string, _desc: string, _schema: unknown, handler: ToolHandler) {
      handlers.set(name, handler)
    },
  } as unknown as Parameters<typeof registerGitTools>[0]
  registerGitTools(server, host)
  function call(name: string, args: Record<string, unknown> = {}) {
    const handler = handlers.get(name)
    if (!handler) throw new Error(`tool not registered: ${name}`)
    return handler(args)
  }
  return { handlers, call }
}

function parse(result: ToolResult): Record<string, unknown> {
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>
}

const ROOT = '/proj/demo'
const host: McpGitHost = { projectRoot: () => ROOT }

const status = {
  isRepo: true,
  branch: 'main',
  upstream: 'origin/main',
  ahead: 1,
  behind: 0,
  remoteUrl: 'git@example.com:demo.git',
  files: [],
}

function resetMocks() {
  git.gitStatus.mockResolvedValue(status)
  git.gitDiff.mockResolvedValue('diff --git a/a b/a')
  git.gitLog.mockResolvedValue([{ hash: 'abc', subject: 'init', author: 'me', date: '2026-01-01' }])
  git.gitStage.mockResolvedValue(undefined)
  git.gitCommit.mockResolvedValue({ commit: 'abc1234' })
  git.gitPushOrigin.mockResolvedValue('pushed')
  for (const fn of Object.values(git)) fn.mockClear()
}

describe('git_status', () => {
  it('reports the working tree without confirmation', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_status')
    expect(parse(result)).toMatchObject({ isRepo: true, branch: 'main', ahead: 1 })
    expect(git.gitStatus).toHaveBeenCalledWith(ROOT)
  })

  it('reports a git failure as an error', async () => {
    resetMocks()
    git.gitStatus.mockRejectedValue(new Error('未找到 git 命令'))
    const { call } = captureTools(host)
    const result = await call('git_status')
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('未找到 git 命令')
  })
})

describe('git_diff / git_log', () => {
  it('reads the working-tree diff by default', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_diff', { path: 'pages/index.js' })
    expect(parse(result)).toMatchObject({ path: 'pages/index.js', staged: false })
    expect(git.gitDiff).toHaveBeenCalledWith(ROOT, 'pages/index.js', false)
  })

  it('reads the staged diff when asked', async () => {
    resetMocks()
    const { call } = captureTools(host)
    await call('git_diff', { path: 'a.js', staged: true })
    expect(git.gitDiff).toHaveBeenCalledWith(ROOT, 'a.js', true)
  })

  it('lists recent commits', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_log', { limit: 5 })
    expect(parse(result)).toMatchObject({ commits: [{ hash: 'abc' }] })
    expect(git.gitLog).toHaveBeenCalledWith(ROOT, 5)
  })
})

describe('git_stage', () => {
  it('stages one file and reports the resulting status', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_stage', { path: 'a.js' })
    expect(git.gitStage).toHaveBeenCalledWith(ROOT, 'a.js')
    expect(parse(result)).toMatchObject({ staged: 'a.js' })
  })

  it('stages everything when no path is given', async () => {
    resetMocks()
    const { call } = captureTools(host)
    await call('git_stage')
    expect(git.gitStage).toHaveBeenCalledWith(ROOT, undefined)
  })
})

describe('git_commit', () => {
  it('refuses without confirm and never runs git', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_commit', { message: 'feat: x' })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('confirm=true')
    expect(git.gitCommit).not.toHaveBeenCalled()
  })

  it('commits and returns the hash plus the new status', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_commit', { message: 'feat: x', confirm: true })
    expect(git.gitCommit).toHaveBeenCalledWith(ROOT, 'feat: x')
    expect(parse(result)).toMatchObject({ commit: 'abc1234' })
  })

  it('surfaces an empty-message refusal from the git layer', async () => {
    resetMocks()
    git.gitCommit.mockRejectedValue(new Error('提交信息不能为空'))
    const { call } = captureTools(host)
    const result = await call('git_commit', { message: '   ', confirm: true })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('提交信息不能为空')
  })
})

describe('git_push', () => {
  it('refuses without confirm and never reaches the remote', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_push')
    expect(result.isError).toBe(true)
    expect(git.gitPushOrigin).not.toHaveBeenCalled()
  })

  it('pushes and reports the output', async () => {
    resetMocks()
    const { call } = captureTools(host)
    const result = await call('git_push', { confirm: true })
    expect(git.gitPushOrigin).toHaveBeenCalledWith(ROOT)
    expect(parse(result)).toMatchObject({ pushed: 'pushed' })
  })
})

describe('no project open', () => {
  it('reports that instead of running git in an unrelated directory', async () => {
    resetMocks()
    const { call } = captureTools({ projectRoot: () => '' })
    const result = await call('git_status')
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('no project is open')
    expect(git.gitStatus).not.toHaveBeenCalled()
  })
})
