/**
 * Contract: `createProject(input, ctx)` is the canonical
 * server-side path for the "新建项目" flow. It must:
 *  - reject an empty/whitespace name, an existing-non-empty target path, an
 *    unknown templateId — with messages the renderer can display verbatim.
 *  - on the happy path: copy the template `source` directory into `path`,
 *    overwrite `project.config.json.projectname` with the user-supplied
 *    name, then register the project with `ctx.projectsProvider.addProject`
 *    and return the resulting Project.
 *
 * Bugs each test catches:
 *  - Missing name-validation lets the user scaffold a project with a blank
 *    name; downstream renderers show "undefined" or crash.
 *  - Missing path-collision check overwrites a user's existing project
 *    silently — data-loss bug.
 *  - Missing template lookup makes the service crash with a TypeError
 *    instead of a friendly "template not found" error.
 *  - Forgetting to call `provider.addProject` leaves a created-on-disk
 *    project absent from the list — user can't open what they just made.
 *  - Forgetting to rewrite projectname makes the new project show with the
 *    template's pre-baked name (e.g. "Blank") instead of the user's input.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

let createProject: typeof import('./create-project-service.js').createProject

beforeEach(async () => {
  vi.resetModules()
  ;({ createProject } = await import('./create-project-service.js'))
})

/** Make a unique tmp directory for each test so they don't trample each other. */
function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-create-test-'))
}

/** Write a minimal "blank-like" template fixture into a fresh dir. Returns absolute path. */
function makeFixtureTemplate(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dimina-tpl-'))
  fs.writeFileSync(path.join(dir, 'app.json'), '{"pages":["pages/index/index"]}')
  fs.writeFileSync(path.join(dir, 'app.js'), 'App({})')
  fs.writeFileSync(
    path.join(dir, 'project.config.json'),
    JSON.stringify({ projectname: 'PLACEHOLDER', appid: 'wxplaceholder' }),
  )
  fs.mkdirSync(path.join(dir, 'pages', 'index'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'pages', 'index', 'index.js'), 'Page({})')
  return dir
}

function makeCtx(injected: Partial<{
  templates: import('./types.js').ProjectTemplate[]
  provider: import('./types.js').ProjectsProvider
  createRemoteApp: (name: string) => Promise<string>
}> = {}) {
  const addProject = vi.fn((p: string) => ({
    name: 'fake-from-provider',
    path: p,
    lastOpened: null,
  }))
  const provider = injected.provider ?? ({
    listProjects: () => [],
    addProject,
    removeProject: vi.fn(),
    validateProjectDir: vi.fn(() => null),
  } as import('./types.js').ProjectsProvider)
  return {
    templates:
      injected.templates ??
      ([{ id: 'blank', name: 'Blank' }] as import('./types.js').ProjectTemplate[]),
    projectsProvider: provider,
    ...(injected.createRemoteApp ? { createRemoteApp: injected.createRemoteApp } : {}),
    addProjectSpy: addProject,
  }
}

describe('createProject — validation', () => {
  it('rejects empty name', async () => {
    const target = path.join(makeTmpDir(), 'sub') // does not exist yet
    const ctx = makeCtx()
    await expect(
      createProject({ name: '', path: target, templateId: 'blank' }, ctx),
    ).rejects.toThrow(/name/i)
  })

  it('rejects whitespace-only name', async () => {
    const target = path.join(makeTmpDir(), 'sub')
    const ctx = makeCtx()
    await expect(
      createProject({ name: '   ', path: target, templateId: 'blank' }, ctx),
    ).rejects.toThrow(/name/i)
  })

  it('rejects an unknown templateId with a message that names the id', async () => {
    const target = path.join(makeTmpDir(), 'sub')
    const ctx = makeCtx()
    await expect(
      createProject(
        { name: 'My App', path: target, templateId: 'no-such-template' },
        ctx,
      ),
    ).rejects.toThrow(/no-such-template/)
  })

  it('rejects when the target path is an existing NON-empty directory (overwrite guard)', async () => {
    const target = makeTmpDir()
    fs.writeFileSync(path.join(target, 'existing.txt'), 'hi')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })
    await expect(
      createProject({ name: 'My App', path: target, templateId: 'blank' }, ctx),
    ).rejects.toThrow(/not empty|already|exists/i)
  })

  it('accepts a non-existent target path (creates it)', async () => {
    const target = path.join(makeTmpDir(), 'new-sub')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })
    const project = await createProject(
      { name: 'My App', path: target, templateId: 'blank' },
      ctx,
    )
    expect(project).toBeDefined()
    expect(fs.existsSync(path.join(target, 'app.json'))).toBe(true)
  })

  it('accepts an existing EMPTY directory as target (typical "user just made a folder" case)', async () => {
    const target = makeTmpDir() // exists, empty
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })
    const project = await createProject(
      { name: 'My App', path: target, templateId: 'blank' },
      ctx,
    )
    expect(project).toBeDefined()
    expect(fs.existsSync(path.join(target, 'app.json'))).toBe(true)
  })
})

describe('createProject — happy path', () => {
  it('copies the template source tree, including nested files', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })
    await createProject(
      { name: 'My App', path: target, templateId: 'blank' },
      ctx,
    )
    expect(fs.existsSync(path.join(target, 'app.json'))).toBe(true)
    expect(fs.existsSync(path.join(target, 'pages', 'index', 'index.js'))).toBe(
      true,
    )
  })

  it("rewrites project.config.json projectname to the URL-encoded user-supplied input.name", async () => {
    const target = path.join(makeTmpDir(), 'new')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })
    await createProject(
      { name: '我的小程序', path: target, templateId: 'blank' },
      ctx,
    )
    const cfg = JSON.parse(
      fs.readFileSync(path.join(target, 'project.config.json'), 'utf-8'),
    ) as { projectname?: string }
    // Same encoding as the rename path (project-repository's writeProjectName)
    // so a name round-trips the same way regardless of which path wrote it.
    expect(cfg.projectname).toBe(encodeURIComponent('我的小程序'))
  })

  it("calls ctx.projectsProvider.addProject(target) so the new project shows up in the list", async () => {
    const target = path.join(makeTmpDir(), 'new')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })
    await createProject(
      { name: 'X', path: target, templateId: 'blank' },
      ctx,
    )
    expect(ctx.addProjectSpy).toHaveBeenCalledTimes(1)
    expect(ctx.addProjectSpy).toHaveBeenCalledWith(target)
  })

  it('defaults to templateId="blank" when input.templateId is omitted', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
        {
          id: 'other',
          name: 'Other',
          // No source — would fail if chosen.
        },
      ],
    })
    const project = await createProject({ name: 'X', path: target }, ctx)
    expect(project).toBeDefined()
    expect(fs.existsSync(path.join(target, 'app.json'))).toBe(true)
  })

  it('invokes template.generate(target, { name }) when the template has no source', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const generate = vi.fn(async (dest: string, _opts: { name: string }) => {
      fs.mkdirSync(dest, { recursive: true })
      fs.writeFileSync(path.join(dest, 'generated.txt'), 'ok')
      fs.writeFileSync(
        path.join(dest, 'project.config.json'),
        JSON.stringify({ projectname: 'PLACEHOLDER' }),
      )
    })
    const ctx = makeCtx({
      templates: [{ id: 'codegen', name: 'CodeGen', generate }],
    })
    await createProject(
      { name: 'CG', path: target, templateId: 'codegen' },
      ctx,
    )
    expect(generate).toHaveBeenCalledTimes(1)
    expect(generate.mock.calls[0]![0]).toBe(target)
    expect(generate.mock.calls[0]![1]).toEqual({ name: 'CG' })
    expect(fs.existsSync(path.join(target, 'generated.txt'))).toBe(true)
    // generate-based templates also get name rewritten in project.config.json.
    const cfg = JSON.parse(
      fs.readFileSync(path.join(target, 'project.config.json'), 'utf-8'),
    ) as { projectname?: string }
    expect(cfg.projectname).toBe('CG')
  })
})

/**
 * Contract: template-source copying must avoid Node's synchronous
 * `fs.cpSync` native fast path (`cpSyncCopyDir`, used whenever no `filter`
 * option is passed). Without a `filter`, that internal binding can
 * `abort()`/`std::terminate()` the whole process on certain filesystem
 * errors (long paths, restricted permissions, non-ASCII paths — mainly hit
 * on Windows) instead of throwing a catchable JS exception
 * (tracked upstream as nodejs/node#63970). `fs.promises.cp` is Node's
 * fully-async, pure-JS-path copy implementation and never reaches that
 * native binding.
 */
describe('createProject — 模板复制必须 asar 安全', () => {
  /**
   * 打包后模板在 `app.asar` 里，而 `fs.cp` / `fs.cpSync` 的目录遍历走原生
   * 文件系统调用，读不到 asar 虚拟层 —— 真实故障是打包版新建项目报
   * `ENOENT, templates/tablet-landscape not found in .../app.asar`。
   *
   * 所以这里钉住：复制走 `readdir` + `copyFile`（都支持 asar），
   * 且**绝不**调用 `fs.cp` / `fs.cpSync`。
   */
  it('用 readdir + copyFile 复制模板，不调用 fs.cp / fs.cpSync', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })

    const cpSyncSpy = vi.spyOn(fs, 'cpSync')
    const cpAsyncSpy = vi.spyOn(fs.promises, 'cp')
    const readdirSpy = vi.spyOn(fs.promises, 'readdir')
    const copyFileSpy = vi.spyOn(fs.promises, 'copyFile')

    try {
      await createProject(
        { name: 'My App', path: target, templateId: 'blank' },
        ctx,
      )

      expect(cpSyncSpy, 'fs.cpSync 读不到 asar').not.toHaveBeenCalled()
      expect(cpAsyncSpy, 'fs.cp 读不到 asar').not.toHaveBeenCalled()
      expect(readdirSpy, '必须用 readdir 遍历（支持 asar）').toHaveBeenCalled()
      expect(copyFileSpy, '必须用 copyFile 复制（支持 asar）').toHaveBeenCalled()
      // 复制真的发生了。
      expect(fs.existsSync(path.join(target, 'app.json'))).toBe(true)
    } finally {
      cpSyncSpy.mockRestore()
      cpAsyncSpy.mockRestore()
      readdirSpy.mockRestore()
      copyFileSpy.mockRestore()
    }
  })

  it('复制失败时 createProject 以 rejection 冒出来（不吞成成功）', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        {
          id: 'blank',
          name: 'Blank',
          source: { type: 'directory', path: fixture },
        },
      ],
    })

    const copyError = new Error(
      'simulated copy failure (e.g. EPERM on a restricted path)',
    )
    const copyFileSpy = vi
      .spyOn(fs.promises, 'copyFile')
      .mockRejectedValue(copyError)

    try {
      await expect(
        createProject(
          { name: 'My App', path: target, templateId: 'blank' },
          ctx,
        ),
      ).rejects.toThrow(copyError.message)
    } finally {
      copyFileSpy.mockRestore()
    }
  })
})

describe('createProject — 服务端应用登记（新建 = 后台新增一个 appId）', () => {
  function fixtureCtx(createRemoteApp: (name: string) => Promise<string>) {
    const fixture = makeFixtureTemplate()
    return makeCtx({
      templates: [
        { id: 'blank', name: 'Blank', source: { type: 'directory', path: fixture } },
      ],
      createRemoteApp,
    })
  }

  it('先建服务端应用，把返回的 appId 写进 project.config.json', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const createRemoteApp = vi.fn(async (_name: string) => 'jymp0123456789abcdef')
    const ctx = fixtureCtx(createRemoteApp)

    await createProject({ name: '  看板 App  ', path: target, templateId: 'blank' }, ctx)

    expect(createRemoteApp).toHaveBeenCalledTimes(1)
    expect(createRemoteApp.mock.calls[0]![0], '发给服务端的名称要 trim').toBe('看板 App')
    const cfg = JSON.parse(fs.readFileSync(path.join(target, 'project.config.json'), 'utf-8'))
    expect(cfg.appid, 'appId 是编译/上传读取的真源').toBe('jymp0123456789abcdef')
    expect(cfg.projectname).toBe(encodeURIComponent('看板 App'))
  })

  it('服务端失败就不落本地目录（不留"本地有、服务端没有"的项目）', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const ctx = fixtureCtx(async () => {
      throw new Error('服务端返回 HTTP 500')
    })

    await expect(
      createProject({ name: 'My App', path: target, templateId: 'blank' }, ctx),
    ).rejects.toThrow(/HTTP 500/)
    expect(fs.existsSync(target), '服务端失败后不应创建目标目录').toBe(false)
  })

  it('单机模式（没有服务端登记）保留模板自带的 appid', async () => {
    const target = path.join(makeTmpDir(), 'new')
    const fixture = makeFixtureTemplate()
    const ctx = makeCtx({
      templates: [
        { id: 'blank', name: 'Blank', source: { type: 'directory', path: fixture } },
      ],
    })

    await createProject({ name: 'My App', path: target, templateId: 'blank' }, ctx)

    const cfg = JSON.parse(fs.readFileSync(path.join(target, 'project.config.json'), 'utf-8'))
    expect(cfg.appid).toBe('wxplaceholder')
  })
})

describe('createProject — 父目录模式：目录名就是 appId', () => {
  function fixtureCtx(
    createRemoteApp?: (name: string) => Promise<string>,
  ) {
    const fixture = makeFixtureTemplate()
    return makeCtx({
      templates: [
        { id: 'blank', name: 'Blank', source: { type: 'directory', path: fixture } },
      ],
      ...(createRemoteApp ? { createRemoteApp } : {}),
    })
  }

  it('在 <父目录>/<appId> 下落项目，appid 与目录名一致', async () => {
    const parentDir = makeTmpDir()
    const ctx = fixtureCtx(async () => 'jymp2e6cd25d25f55ef4')

    const project = await createProject(
      { name: '看板 App', parentDir, templateId: 'blank' },
      ctx,
    )

    const expected = path.join(parentDir, 'jymp2e6cd25d25f55ef4')
    expect(project.path).toBe(expected)
    expect(fs.existsSync(path.join(expected, 'app.json'))).toBe(true)
    const cfg = JSON.parse(fs.readFileSync(path.join(expected, 'project.config.json'), 'utf-8'))
    expect(cfg.appid).toBe('jymp2e6cd25d25f55ef4')
    expect(cfg.projectname).toBe(encodeURIComponent('看板 App'))
  })

  it('单机模式没有 appId 时退化成项目名 slug 作为目录名', async () => {
    const parentDir = makeTmpDir()
    const ctx = fixtureCtx()

    const project = await createProject(
      { name: 'My / Bad : App', parentDir, templateId: 'blank' },
      ctx,
    )

    expect(project.path).toBe(path.join(parentDir, 'My-Bad-App'))
    expect(fs.existsSync(path.join(parentDir, 'My-Bad-App', 'app.json'))).toBe(true)
  })

  it('父目录不存在时直接拒绝，且不调用服务端（不留下后台孤儿应用）', async () => {
    const parentDir = path.join(makeTmpDir(), 'missing')
    const createRemoteApp = vi.fn(async () => 'jymp-should-not-happen')
    const ctx = fixtureCtx(createRemoteApp)

    await expect(
      createProject({ name: 'My App', parentDir, templateId: 'blank' }, ctx),
    ).rejects.toThrow(/Parent directory does not exist/)
    expect(createRemoteApp, '参数错误不该先建后台应用').not.toHaveBeenCalled()
  })

  it('父目录位置已被同名非空目录占用时拒绝覆盖', async () => {
    const parentDir = makeTmpDir()
    const occupied = path.join(parentDir, 'jymp-taken')
    fs.mkdirSync(occupied)
    fs.writeFileSync(path.join(occupied, 'keep.txt'), 'hi')
    const ctx = fixtureCtx(async () => 'jymp-taken')

    await expect(
      createProject({ name: 'My App', parentDir, templateId: 'blank' }, ctx),
    ).rejects.toThrow(/not empty/i)
    expect(fs.readFileSync(path.join(occupied, 'keep.txt'), 'utf-8')).toBe('hi')
  })
})
