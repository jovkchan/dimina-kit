/**
 * Upload tools: preview is free, running the chain needs confirmation.
 *
 * Contracts pinned here:
 *  - `upload_plan` reports blockers (not a repo, no appid, not logged in)
 *    instead of throwing, so a client can act on the answer
 *  - `upload_run` refuses without `confirm: true` and never touches git or the
 *    server
 *  - a half-success ("code pushed, publish failed") surfaces as an error with
 *    the original message, so the caller does not retry the whole chain
 *  - with no project open, both tools report that
 */
import { describe, expect, it, vi } from 'vitest'
import { registerUploadTools } from './upload-tools.js'
import type { McpUploadHost } from '../upload-surface.js'

const deps = vi.hoisted(() => ({
  listProjects: vi.fn(),
  gitStatus: vi.fn(),
  quickUpload: vi.fn(),
  createMpsAppCreator: vi.fn(() => ({})),
}))

vi.mock('../../projects/project-repository.js', () => ({
  listProjects: deps.listProjects,
}))

vi.mock('../../git/index.js', () => ({
  gitStatus: deps.gitStatus,
}))

vi.mock('../../git/quick-upload.js', () => ({
  quickUpload: deps.quickUpload,
}))

vi.mock('../../mps/index.js', () => ({
  createMpsAppCreator: deps.createMpsAppCreator,
}))

interface ToolResult {
  content: { type: string; text: string }[]
  isError?: boolean
}
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>

function captureTools(host: McpUploadHost) {
  const handlers = new Map<string, ToolHandler>()
  const server = {
    tool(name: string, _desc: string, _schema: unknown, handler: ToolHandler) {
      handlers.set(name, handler)
    },
  } as unknown as Parameters<typeof registerUploadTools>[0]
  registerUploadTools(server, host)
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
const session = {
  token: 't',
  baseUrl: 'http://localhost:8085',
  user: { userName: 'dev', nickName: '开发者', employeeNo: 'E1' },
}

function makeHost(overrides: Partial<McpUploadHost> = {}): McpUploadHost {
  return {
    projectRoot: () => ROOT,
    session: () => session,
    mpsBaseUrl: () => 'http://localhost:8085/mps',
    ...overrides,
  }
}

const cleanStatus = {
  isRepo: true,
  branch: 'main',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  remoteUrl: 'git@example.com:demo.git',
  files: [],
}

function resetMocks() {
  deps.listProjects.mockReturnValue([{ name: 'demo', path: ROOT, appId: 'wx123' }])
  deps.gitStatus.mockResolvedValue(cleanStatus)
  deps.quickUpload.mockResolvedValue({
    commit: 'abc1234',
    pushed: 'pushed',
    tag: '1.0.0',
    steps: ['commit', 'push', 'publish'],
  })
  for (const fn of Object.values(deps)) fn.mockClear()
}

describe('upload_plan', () => {
  it('reports a ready plan without changing anything', async () => {
    resetMocks()
    const { call } = captureTools(makeHost())
    const result = await call('upload_plan')
    expect(parse(result)).toMatchObject({
      appId: 'wx123',
      hasChanges: false,
      needsPush: false,
      blockedBy: null,
    })
    expect(deps.quickUpload).not.toHaveBeenCalled()
  })

  it('reports a missing appid as a blocker instead of throwing', async () => {
    resetMocks()
    deps.listProjects.mockReturnValue([{ name: 'demo', path: ROOT }])
    const { call } = captureTools(makeHost())
    const result = await call('upload_plan')
    expect(result.isError).toBeUndefined()
    expect(parse(result)).toMatchObject({ appId: null, blockedBy: 'project.config.json has no appid' })
  })

  it('reports a missing session as a blocker', async () => {
    resetMocks()
    const { call } = captureTools(makeHost({ session: () => null }))
    const result = await call('upload_plan')
    expect(parse(result)).toMatchObject({ blockedBy: 'not logged in — publishing needs a session' })
  })

  it('reports a non-repo project as a blocker', async () => {
    resetMocks()
    deps.gitStatus.mockResolvedValue({ ...cleanStatus, isRepo: false })
    const { call } = captureTools(makeHost())
    const result = await call('upload_plan')
    expect(parse(result)).toMatchObject({ blockedBy: 'the project is not a git repository' })
  })

  it('reports that a push is needed when the branch is ahead', async () => {
    resetMocks()
    deps.gitStatus.mockResolvedValue({ ...cleanStatus, ahead: 2 })
    const { call } = captureTools(makeHost())
    const result = await call('upload_plan')
    expect(parse(result)).toMatchObject({ ahead: 2, needsPush: true })
  })
})

describe('upload_run', () => {
  it('refuses without confirm and never runs the chain', async () => {
    resetMocks()
    const { call } = captureTools(makeHost())
    const result = await call('upload_run', { message: 'feat: x', tag: '1.0.0' })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('confirm=true')
    expect(deps.quickUpload).not.toHaveBeenCalled()
  })

  it('runs the chain with the project appId and the session author', async () => {
    resetMocks()
    const { call } = captureTools(makeHost())
    const result = await call('upload_run', {
      message: 'feat: x',
      tag: '1.0.0',
      confirm: true,
    })
    expect(deps.quickUpload).toHaveBeenCalledWith(expect.objectContaining({
      dirPath: ROOT,
      appId: 'wx123',
      message: 'feat: x',
      tag: '1.0.0',
      author: { name: '开发者', email: 'E1@dimina.local' },
    }))
    expect(parse(result)).toMatchObject({ tag: '1.0.0', steps: ['commit', 'push', 'publish'] })
  })

  it('surfaces a half-success (pushed but publish failed) as an error', async () => {
    resetMocks()
    deps.quickUpload.mockRejectedValue(new Error('代码已上传，但发布 1.0.0 失败：服务端 500'))
    const { call } = captureTools(makeHost())
    const result = await call('upload_run', { message: 'x', tag: '1.0.0', confirm: true })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('代码已上传')
  })

  it('refuses when the project has no appid', async () => {
    resetMocks()
    deps.listProjects.mockReturnValue([{ name: 'demo', path: ROOT }])
    const { call } = captureTools(makeHost())
    const result = await call('upload_run', { message: 'x', tag: '1.0.0', confirm: true })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('no appid')
    expect(deps.quickUpload).not.toHaveBeenCalled()
  })

  it('refuses when not logged in', async () => {
    resetMocks()
    const { call } = captureTools(makeHost({ session: () => null }))
    const result = await call('upload_run', { message: 'x', tag: '1.0.0', confirm: true })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('not logged in')
    expect(deps.quickUpload).not.toHaveBeenCalled()
  })
})

describe('no project open', () => {
  it('reports that instead of planning against an unrelated directory', async () => {
    resetMocks()
    const { call } = captureTools(makeHost({ projectRoot: () => '' }))
    const result = await call('upload_plan')
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('no project is open')
    expect(deps.gitStatus).not.toHaveBeenCalled()
  })
})
