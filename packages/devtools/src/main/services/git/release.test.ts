/**
 * 上传（发布副本路径）的目录生命周期。
 *
 * 真实故障：首次上传时 `resolveReleaseDir(appId)` 指向的目录还不存在，
 * `ensureRepo` 直接对它跑 `git rev-parse` —— `execFile` 在 cwd 不存在时报的是
 * `spawn git ENOENT`，和"git 没装"的报错一模一样。用户看到红字会去重装 git，
 * 而真正的原因是发布副本目录还没建。
 *
 * 不变量：`uploadRelease` 必须自己把目录建出来，不依赖调用方先创建。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { uploadRelease } from './release.js'

vi.setConfig({ testTimeout: 30_000 })

const AUTHOR = { name: 'Dimina Test', email: 'test@dimina.local' }
const dirs: string[] = []

function tmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

/** 一个最小的"项目源码"目录（上传只做快照复制，不需要是 git 仓库）。 */
function makeProject(): string {
  const dir = tmpDir('dimina-release-src-')
  fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/index/index"]}\n')
  fs.mkdirSync(path.join(dir, 'pages', 'index'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'pages', 'index', 'index.js'), 'Page({})\n')
  return dir
}

/** 一个本地裸仓库，充当 push 目标。 */
function makeBareRemote(): string {
  const root = tmpDir('dimina-release-remote-')
  const bare = path.join(root, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  return bare
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('uploadRelease — 发布副本目录', () => {
  it('发布副本目录不存在时自动创建，不报 spawn git ENOENT', async () => {
    const projectDir = makeProject()
    const remote = makeBareRemote()
    // 关键：releaseDir 的父目录都不存在，模拟首次上传。
    const releaseDir = path.join(tmpDir('dimina-release-parent-'), 'nested', 'release')

    expect(fs.existsSync(releaseDir), '前置条件：目录确实不存在').toBe(false)

    const result = await uploadRelease({
      projectDir,
      releaseDir,
      author: AUTHOR,
      authUrl: remote,
      message: '首次上传',
    })

    expect(result.commit, '必须真的产生一条提交').not.toBe('')
    expect(fs.existsSync(releaseDir), '目录必须被创建出来').toBe(true)
    expect(fs.existsSync(path.join(releaseDir, '.git')), '必须初始化成 git 仓库').toBe(true)
    // 源码快照真的复制进去了。
    expect(fs.existsSync(path.join(releaseDir, 'app.json'))).toBe(true)
  })

  /**
   * 服务端建仓时带 `initialize_with_readme: true`，所以远端一开始就有一个
   * 本地没有的提交。发布副本是独立仓库（每次上传都是新基线），首次 push 必然
   * 被拒：`! [rejected] HEAD -> main (fetch first)`。
   *
   * 不处理的话用户看到的是"上传失败"，而代码其实一条都没推上去。
   */
  it('远端已有 README 提交时自动合并后推送成功（首次上传）', async () => {
    const projectDir = makeProject()
    const remote = makeBareRemote()

    // 模拟服务端建仓：远端先有一个 README 提交（与本地无共同祖先）。
    const seed = tmpDir('dimina-release-seed-')
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: seed })
    fs.writeFileSync(path.join(seed, 'README.md'), '# repo\n')
    execFileSync('git', ['add', '-A'], { cwd: seed })
    execFileSync('git', ['-c', 'user.name=Seed', '-c', 'user.email=seed@x', 'commit', '-q', '-m', 'Initial commit'], { cwd: seed })
    execFileSync('git', ['push', '--quiet', remote, 'HEAD:refs/heads/main'], { cwd: seed })

    const releaseDir = path.join(tmpDir('dimina-release-first-'), 'release')

    const result = await uploadRelease({
      projectDir,
      releaseDir,
      author: AUTHOR,
      authUrl: remote,
      message: '首次上传',
    })

    expect(result.commit).not.toBe('')

    // 从发布副本读远端 main 的内容（裸仓库不能直接 ls-tree：
    // 新版 git 默认 safe.bareRepository=explicit）。
    execFileSync('git', ['fetch', '--quiet', remote, 'main'], { cwd: releaseDir })
    const remoteFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', 'FETCH_HEAD'], {
      cwd: releaseDir,
      encoding: 'utf8',
    })
    expect(remoteFiles, 'README 必须保留（合并而非强推）').toContain('README.md')
    expect(remoteFiles, '源码必须推上去').toContain('app.json')
  })

  it('目录已存在时复用，不重复 init（幂等）', async () => {
    const projectDir = makeProject()
    const remote = makeBareRemote()
    const releaseDir = tmpDir('dimina-release-existing-')

    await uploadRelease({
      projectDir,
      releaseDir,
      author: AUTHOR,
      authUrl: remote,
      message: '第一次',
    })
    // 第二次上传同一个副本目录：不该因为"已经是仓库"而失败。
    const second = await uploadRelease({
      projectDir,
      releaseDir,
      author: AUTHOR,
      authUrl: remote,
      message: '第二次',
    })

    expect(second.commit).not.toBe('')
  })
})
