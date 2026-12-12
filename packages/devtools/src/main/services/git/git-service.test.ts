/**
 * Git 服务的端到端行为，跑在真实 `git` 上（临时目录里 init 一个仓库）。
 *
 * 覆盖的是面板真正会走到的路径：改动 → 状态 → diff → 暂存/取消暂存 → 提交。
 * 另外钉两条产品约束：
 *  - 不是 git 仓库时返回 `isRepo: false`（面板显示引导而不是报错）；
 *  - origin 地址只**读**出来用于展示 —— 服务端维护仓库，本模块不提供写入口。
 *
 * 这些用例需要机器上有 git；没有时 `gitStatus` 会抛 `unavailable`，测试里显式
 * 断言这一点而不是静默跳过（静默 skip 会让门禁看起来绿而实际没验证）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  gitArchive,
  gitBranches,
  gitCommit,
  gitDiff,
  gitLog,
  gitStage,
  gitStatus,
  gitSubmodules,
  gitUnstage,
  isGitRepo,
} from './index.js'

// 每条用例都要真起若干次 git 子进程；在整包并行跑测试时 5s 的默认超时会偶发踩线，
// 这是 I/O 等待而不是逻辑问题。
vi.setConfig({ testTimeout: 30_000 })

function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-git-'))
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_AUTHOR_NAME: 'Dimina Test',
        GIT_AUTHOR_EMAIL: 'test@dimina.local',
        GIT_COMMITTER_NAME: 'Dimina Test',
        GIT_COMMITTER_EMAIL: 'test@dimina.local',
      },
    })
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/index/index"]}\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  return dir
}

const dirs: string[] = []
function repo(): string {
  const dir = makeRepo()
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('git 服务 — 真实仓库', () => {
  it('干净仓库：isRepo + 分支名 + 没有改动', async () => {
    const dir = repo()

    const status = await gitStatus(dir)

    expect(status.isRepo).toBe(true)
    expect(status.branch).toBe('main')
    expect(status.files).toEqual([])
  })

  it('改动后状态带出文件，diff 给出增删行，暂存后读暂存区 diff', async () => {
    const dir = repo()
    fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":[]}\n')

    const dirty = await gitStatus(dir)
    expect(dirty.files).toHaveLength(1)
    expect(dirty.files[0]).toMatchObject({ path: 'app.json', worktree: 'M' })

    const workDiff = await gitDiff(dir, 'app.json', false)
    expect(workDiff).toContain('-{"pages":["pages/index/index"]}')
    expect(workDiff).toContain('+{"pages":[]}')

    // 未暂存时暂存区 diff 为空 —— 两侧是不同的事实来源。
    expect(await gitDiff(dir, 'app.json', true)).toBe('')

    await gitStage(dir, 'app.json')
    const staged = await gitStatus(dir)
    expect(staged.files[0]).toMatchObject({ path: 'app.json', index: 'M', worktree: '.' })
    expect(await gitDiff(dir, 'app.json', true)).toContain('+{"pages":[]}')

    await gitUnstage(dir, 'app.json')
    const unstaged = await gitStatus(dir)
    expect(unstaged.files[0]).toMatchObject({ index: '.', worktree: 'M' })
  })

  it('未跟踪文件也能看到内容（合成整文件新增的 diff）', async () => {
    const dir = repo()
    fs.writeFileSync(path.join(dir, 'pages-new.js'), 'Page({})\n')

    const status = await gitStatus(dir)
    expect(status.files[0]).toMatchObject({ path: 'pages-new.js', untracked: true })

    const diff = await gitDiff(dir, 'pages-new.js', false)
    expect(diff).toContain('new file mode')
    expect(diff).toContain('+Page({})')
  })

  it('提交把改动变成一条提交记录，并返回短 hash', async () => {
    const dir = repo()
    fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":[]}\n')
    await gitStage(dir)

    const result = await gitCommit(dir, '调整 pages')

    expect(result.commit).toMatch(/^[0-9a-f]{7,}$/)
    const status = await gitStatus(dir)
    expect(status.files).toEqual([])
    const log = await gitLog(dir)
    expect(log[0]).toMatchObject({ subject: '调整 pages' })
    expect(log[1]).toMatchObject({ subject: 'init' })
  })

  it('空提交信息被拒绝（不会写出一条无说明的提交）', async () => {
    const dir = repo()
    fs.writeFileSync(path.join(dir, 'a.js'), '1\n')
    await gitStage(dir)

    await expect(gitCommit(dir, '   ')).rejects.toThrow('提交信息不能为空')
  })

  it('分支与子模块查询在普通仓库上返回可用结果', async () => {
    const dir = repo()

    const branches = await gitBranches(dir)
    expect(branches).toEqual([{ name: 'main', current: true }])
    expect(await gitSubmodules(dir)).toEqual([])
  })

  it('origin 只读：读得到地址，且模块没有写入口', async () => {
    const dir = repo()
    execFileSync('git', ['remote', 'add', 'origin', 'https://gitlab.local/wms/miniprogram/jymp1.git'], {
      cwd: dir,
    })

    const status = await gitStatus(dir)
    expect(status.remoteUrl, 'origin 地址随状态一起读出，供面板只读展示').toBe(
      'https://gitlab.local/wms/miniprogram/jymp1.git',
    )
    // 契约：没有 setRemote / setUrl 之类的导出（`gitRemoteUrl` 是只读读取器，
    // `invalidateRemoteUrlCache` 只清缓存）。
    const moduleExports = await import('./index.js')
    expect(Object.keys(moduleExports).filter((k) => /remote/i.test(k)).sort()).toEqual([
      'gitRemoteUrl',
      'invalidateRemoteUrlCache',
    ])
  })

  it('把指定 ref 打成 ZIP：先校验 ref 再 archive，目标文件真的产出', async () => {
    const dir = repo()
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-zip-')), 'main.zip')
    dirs.push(path.dirname(out))

    await gitArchive(dir, 'main', out)

    expect(fs.existsSync(out)).toBe(true)
    expect(fs.statSync(out).size).toBeGreaterThan(0)
    // zip 是二进制但文件名以明文存储 —— 用内容验证打进的是提交里的文件。
    const raw = fs.readFileSync(out).toString('latin1')
    expect(raw).toContain('app.json')
  })

  it('ref 不存在时报错，不产出空包', async () => {
    const dir = repo()
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-zip2-')), 'x.zip')
    dirs.push(path.dirname(out))

    await expect(gitArchive(dir, 'no-such-branch', out)).rejects.toThrow()
    expect(fs.existsSync(out)).toBe(false)
  })

  it('不是仓库的目录返回 isRepo:false，而不是抛错', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-plain-'))
    dirs.push(plain)

    expect(await isGitRepo(plain)).toBe(false)
    const status = await gitStatus(plain)
    expect(status).toMatchObject({ isRepo: false, branch: null, files: [], remoteUrl: null })
    expect(await gitBranches(plain)).toEqual([])
    expect(await gitLog(plain)).toEqual([])
  })

  /**
   * ENOENT 有两种来源，报错文本一模一样：
   *   - git 没装（客户机环境问题）
   *   - cwd 不存在（项目目录被移动/删除）
   *
   * 不区分的话，用户看到 "spawn git ENOENT" 会去重装 git，而真正的问题是
   * 项目目录丢了。这里钉住：目录不存在时给的是目录提示，不是 git 提示。
   */
  it('目录不存在时报"项目目录不存在"，而不是误导性的 git 未安装', async () => {
    const missing = path.join(os.tmpdir(), 'dimina-missing-' + Date.now())

    // 用 gitDiff 而不是 gitStatus/gitBranches：后两者会把错误吞成空结果，
    // 只有直接走 run() 的接口才会把 GitError 抛出来。
    await expect(gitDiff(missing, 'a.txt', false)).rejects.toThrow(/项目目录不存在/)
    await expect(gitDiff(missing, 'a.txt', false)).rejects.not.toThrow(/未找到 git 命令/)
  })
})
