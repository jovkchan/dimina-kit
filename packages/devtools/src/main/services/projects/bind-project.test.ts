/**
 * `bindProjectToApp` 是"服务端应用 ↔ 本地目录"绑定的唯一入口。
 *
 * 不变量：
 *  - 绑定 = 把 appId 写进目录自己的 `project.config.json`，然后登记项目；
 *    没有第二份映射表，所以 `listProjects()` 读到的 appId 一定和 /v1/dev/app/list 对得上。
 *  - 目录已绑**另一个** appId 必须拒绝：否则会把 A 应用的项目悄悄指到 B 应用。
 *  - 同一 appId 重复绑定是幂等的：用户重复点不该报错，也不该重写文件。
 *  - 不是小程序项目的目录（provider 校验失败）必须拒绝，且不写任何文件。
 */
import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { bindProjectToApp } from './bind-project.js'
import type { Project, ProjectsProvider } from './types.js'

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-bind-test-'))
}

function writeProjectDir(config: Record<string, unknown>, dir = makeTmpDir()): string {
  fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":[]}')
  fs.writeFileSync(path.join(dir, 'project.config.json'), JSON.stringify(config, null, 2))
  return dir
}

function readConfig(dir: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(dir, 'project.config.json'), 'utf-8'))
}

function makeCtx(validateProjectDir?: (dirPath: string) => string | null) {
  const addProject = vi.fn((dirPath: string): Project => ({
    name: path.basename(dirPath),
    path: dirPath,
  }))
  const provider: ProjectsProvider = {
    listProjects: () => [],
    addProject,
    removeProject: () => {},
    ...(validateProjectDir ? { validateProjectDir } : {}),
  }
  return { ctx: { projectsProvider: provider }, addProject }
}

describe('bindProjectToApp', () => {
  it('把 appId 写进 project.config.json 并登记项目，且保留其它字段', async () => {
    const dir = writeProjectDir({ projectname: '演示', setting: { es6: true } })
    const { ctx, addProject } = makeCtx()

    const project = await bindProjectToApp({ appId: 'jymp0da9199b8', dirPath: dir }, ctx)

    expect(readConfig(dir)).toEqual({
      projectname: '演示',
      setting: { es6: true },
      appid: 'jymp0da9199b8',
    })
    expect(addProject).toHaveBeenCalledWith(dir)
    expect(project.path).toBe(dir)
  })

  it('目录已绑定另一个 appId 时拒绝，且不修改配置', async () => {
    const dir = writeProjectDir({ projectname: '演示', appid: 'jymp-other' })
    const { ctx, addProject } = makeCtx()

    await expect(
      bindProjectToApp({ appId: 'jymp0da9199b8', dirPath: dir }, ctx),
    ).rejects.toThrow('jymp-other')

    expect(readConfig(dir).appid).toBe('jymp-other')
    expect(addProject, '冲突时不能登记项目').not.toHaveBeenCalled()
  })

  it('同一 appId 重复绑定是幂等的，配置内容不变', async () => {
    const dir = writeProjectDir({ projectname: '演示', appid: 'jymp0da9199b8' })
    const { ctx, addProject } = makeCtx()
    const before = fs.readFileSync(path.join(dir, 'project.config.json'), 'utf-8')

    await bindProjectToApp({ appId: 'jymp0da9199b8', dirPath: dir }, ctx)

    expect(fs.readFileSync(path.join(dir, 'project.config.json'), 'utf-8')).toBe(before)
    expect(addProject).toHaveBeenCalledWith(dir)
  })

  it('provider 判定不是小程序项目时拒绝，且不写配置', async () => {
    const dir = writeProjectDir({ projectname: '空目录' })
    const { ctx, addProject } = makeCtx(() => '该目录不是小程序项目')
    const before = fs.readFileSync(path.join(dir, 'project.config.json'), 'utf-8')

    await expect(
      bindProjectToApp({ appId: 'jymp0da9199b8', dirPath: dir }, ctx),
    ).rejects.toThrow('该目录不是小程序项目')

    expect(fs.readFileSync(path.join(dir, 'project.config.json'), 'utf-8')).toBe(before)
    expect(addProject).not.toHaveBeenCalled()
  })

  it('缺少 appId 或目录时拒绝', async () => {
    const { ctx } = makeCtx()
    await expect(bindProjectToApp({ appId: '  ', dirPath: makeTmpDir() }, ctx)).rejects.toThrow(
      '缺少 appId',
    )
    await expect(bindProjectToApp({ appId: 'jymp-x', dirPath: '' }, ctx)).rejects.toThrow(
      '请选择项目源码目录',
    )
  })
})
