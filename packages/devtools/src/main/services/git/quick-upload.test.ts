/**
 * 一键上传（暂存 → 提交 → 推送 → 发布）跑在真实 git 上。
 *
 * 核心不变量：**每一步都可能已经做过了**。用户可能刚在版本控制面板里提交过、
 * 刚推送过，或者代码早就传上去只差发布。所以这里按真实状态决定跑哪几步：
 *  - 没有改动 → 不提交（重复提交会造出空提交）；
 *  - 没有待推送提交 → 不推送（重复推送是空操作，还会白等一次网络）；
 *  - 只剩发布 → 只发布。
 *
 * 另一条必须钉住的边界：代码已经推上去、发布失败时，错误要说清"代码已上传"，
 * 否则用户会以为整次上传都白做，重试时又推一遍。
 *
 * 需要机器上有 git；没有时用例会直接失败而不是静默跳过（静默 skip 会让门禁
 * 看起来绿而实际没验证）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { quickUpload, type QuickUploadServer } from './quick-upload.js'

vi.setConfig({ testTimeout: 30_000 })

const AUTHOR = { name: 'Dimina Test', email: 'test@dimina.local' }
const APP_ID = 'jymp0da9199b8c6fcefb'

const dirs: string[] = []

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: AUTHOR.name,
      GIT_AUTHOR_EMAIL: AUTHOR.email,
      GIT_COMMITTER_NAME: AUTHOR.name,
      GIT_COMMITTER_EMAIL: AUTHOR.email,
    },
  })
}

/** 一个带 origin（本地裸仓库）的工作仓库 —— 走 `gitPushOrigin` 那条路径。 */
function repoWithOrigin(): { dir: string; origin: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-quick-upload-'))
  dirs.push(root)
  const origin = path.join(root, 'origin.git')
  const dir = path.join(root, 'work')
  fs.mkdirSync(dir)
  gitIn(root, 'init', '-q', '--bare', '-b', 'main', origin)
  gitIn(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/index/index"]}\n')
  gitIn(dir, 'add', '-A')
  gitIn(dir, 'commit', '-q', '-m', 'init')
  gitIn(dir, 'remote', 'add', 'origin', origin)
  gitIn(dir, 'push', '-q', '-u', 'origin', 'HEAD:refs/heads/main')
  return { dir, origin }
}

/**
 * 远端分支最新一条提交的说明。
 *
 * 不直接读裸仓库：新版 git 默认 `safe.bareRepository=explicit`，从外部读裸仓库
 * 会被拒绝。改从工作仓库的 `origin/main` 跟踪引用读 —— push 之后它就是远端的
 * 真实状态。
 */
function remoteHeadSubject(dir: string): string {
  return gitIn(dir, 'log', '--format=%s', '-1', 'origin/main').trim()
}

/** 远端已有的 tag 列表。 */
function remoteTags(dir: string): string[] {
  return gitIn(dir, 'ls-remote', '--tags', 'origin')
    .split('\n')
    .map((line) => line.replace(/.*refs\/tags\//, '').trim())
    .filter(Boolean)
}

function server(overrides: Partial<QuickUploadServer> = {}): QuickUploadServer {
  return {
    getRepo: vi.fn(async () => ({ pushUrl: 'unused' })),
    submitVersion: vi.fn(async () => ({ versionId: 42 })),
    ...overrides,
  }
}

function upload(dir: string, srv: QuickUploadServer, overrides: Record<string, unknown> = {}) {
  return quickUpload({
    dirPath: dir,
    appId: APP_ID,
    message: '首页改版',
    tag: 'v1.0.0',
    author: AUTHOR,
    server: srv,
    ...overrides,
  })
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('一键上传 — 真实仓库', () => {
  it('有改动：提交 + 推送 + 发布三步都跑', async () => {
    const { dir } = repoWithOrigin()
    fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/home/index"]}\n')
    const srv = server()

    const result = await upload(dir, srv, { versionName: '春节版', changelog: '首页改版' })

    expect(result.steps).toEqual(['commit', 'push', 'publish'])
    expect(result.commit).not.toBe('')
    expect(result.versionId).toBe(42)
    // 提交真的进了 origin，tag 也推上去了。
    expect(remoteHeadSubject(dir)).toBe('首页改版')
    expect(remoteTags(dir)).toContain('v1.0.0')
    expect(srv.submitVersion).toHaveBeenCalledWith(APP_ID, 'v1.0.0', '首页改版', '春节版')
  })

  it('已经提交并推送过：只补发布这一步', async () => {
    const { dir } = repoWithOrigin()
    const srv = server()

    const result = await upload(dir, srv)

    expect(result.steps, '没有改动、没有待推送提交时不该重复提交/推送').toEqual(['publish'])
    expect(result.commit).toBe('')
    expect(result.pushed).toBe('skipped')
    expect(srv.submitVersion).toHaveBeenCalledTimes(1)
  })

  it('已提交但没推送：跳过提交，只推送 + 发布', async () => {
    const { dir } = repoWithOrigin()
    fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/home/index"]}\n')
    gitIn(dir, 'add', '-A')
    gitIn(dir, 'commit', '-q', '-m', '本地已提交')
    const srv = server()

    const result = await upload(dir, srv)

    expect(result.steps).toEqual(['push', 'publish'])
    expect(remoteHeadSubject(dir)).toBe('本地已提交')
  })

  it('有改动但没写提交说明：直接拒绝，不把工作区留在半截状态', async () => {
    const { dir } = repoWithOrigin()
    fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/home/index"]}\n')
    const srv = server()

    await expect(upload(dir, srv, { message: '   ' })).rejects.toThrow(
      '有改动需要提交，请填写提交说明',
    )
    expect(srv.submitVersion).not.toHaveBeenCalled()
    // 没有偷偷暂存：改动仍在工作区，用户补上说明再点一次即可。
    expect(gitIn(dir, 'status', '--porcelain').trim()).toBe('M app.json')
  })

  it('代码已推送但发布失败：错误里必须说明代码已上传', async () => {
    const { dir } = repoWithOrigin()
    fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/home/index"]}\n')
    const srv = server({
      submitVersion: vi.fn(async () => {
        throw new Error('版本号已存在')
      }),
    })

    await expect(upload(dir, srv)).rejects.toThrow(
      /代码已上传，但发布 v1\.0\.0 失败：版本号已存在/,
    )

    // 代码确实已经在 origin 上了 —— 这正是必须说清"已上传"的原因。
    expect(remoteHeadSubject(dir)).toBe('首页改版')
  })

  it('版本号为空时直接拒绝，不做任何 git 操作', async () => {
    const { dir } = repoWithOrigin()
    const srv = server()

    await expect(upload(dir, srv, { tag: '   ' })).rejects.toThrow('请填写版本号')
    expect(srv.submitVersion).not.toHaveBeenCalled()
  })
})
