/**
 * `parseStatusZ` 是整块 git 集成里最容易出错的一环：porcelain v2 的记录类型不同、
 * 字段数不同，重命名还额外跟一条原路径记录。用固定字符串把这些形态钉住，这样解析
 * 回归不依赖机器上有没有 git、也不依赖仓库当前状态。
 */
import { describe, expect, it } from 'vitest'
import { parseStatusZ } from './index.js'

const NUL = '\0'

describe('parseStatusZ — porcelain v2', () => {
  it('解析分支头部（head / upstream / ahead-behind）', () => {
    const raw =
      `# branch.oid 1234567${NUL}` +
      `# branch.head main${NUL}` +
      `# branch.upstream origin/main${NUL}` +
      `# branch.ab +2 -3${NUL}`

    const status = parseStatusZ(raw)

    expect(status.isRepo).toBe(true)
    expect(status.branch).toBe('main')
    expect(status.upstream).toBe('origin/main')
    expect(status.ahead).toBe(2)
    expect(status.behind).toBe(3)
    expect(status.files).toEqual([])
  })

  it('普通改动带出暂存区与工作区两侧的状态', () => {
    // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
    const raw = `1 M. N... 100644 100644 100644 abc def src/app.js${NUL}`

    const [file] = parseStatusZ(raw).files

    expect(file).toEqual({ path: 'src/app.js', index: 'M', worktree: '.' })
  })

  it('未跟踪文件标记为 untracked，状态字符两侧都是 ?', () => {
    const raw = `? pages/new/index.wxml${NUL}`

    const [file] = parseStatusZ(raw).files

    expect(file).toEqual({
      path: 'pages/new/index.wxml',
      index: '?',
      worktree: '?',
      untracked: true,
    })
  })

  it('重命名记录吞掉紧随其后的原路径，路径不受空格影响', () => {
    // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>  再一条原路径
    const raw =
      `2 R. N... 100644 100644 100644 abc def R100 pages/new name.wxml${NUL}` +
      `pages/old name.wxml${NUL}` +
      `? tail.txt${NUL}`

    const status = parseStatusZ(raw)

    expect(status.files).toHaveLength(2)
    expect(status.files[0]).toMatchObject({
      path: 'pages/new name.wxml',
      origPath: 'pages/old name.wxml',
      index: 'R',
    })
    // 原路径不能被当成独立的一条改动。
    expect(status.files[1]).toMatchObject({ path: 'tail.txt', untracked: true })
  })

  it('冲突记录被标记成 conflicted', () => {
    // u <xy> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
    const raw = `u UU N... 100644 100644 100644 100644 a1 b2 c3 pages/conflict.js${NUL}`

    const [file] = parseStatusZ(raw).files

    expect(file).toMatchObject({
      path: 'pages/conflict.js',
      index: 'U',
      worktree: 'U',
      conflicted: true,
    })
  })

  it('忽略 ignored 记录（`!`）', () => {
    const raw = `! node_modules/x.js${NUL}`

    expect(parseStatusZ(raw).files).toEqual([])
  })
})
