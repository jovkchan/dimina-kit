import { app, BrowserWindow, dialog } from 'electron'
import path from 'path'
import { ProjectsChannel, DialogChannel } from '../../shared/ipc-channels.js'
import {
  ProjectsAddSchema,
  ProjectsOpenEditDialogSchema,
  ProjectsRemoveSchema,
  ProjectsUpdateSchema,
} from '../../shared/ipc-schemas.js'
// eslint-disable-next-line no-restricted-syntax -- grandfathered(workbench-context): shrink-only
import type { WorkbenchContext } from '../services/workbench-context.js'
import type { WorkbenchModule } from '../services/module.js'
import type { Disposable } from '@dimina-kit/electron-deck/main'
import { validate } from '../utils/ipc-schema.js'
import { IpcRegistry } from '../utils/ipc-registry.js'
import { toIpcContextSource, type IpcInput } from '../utils/ipc-context-source.js'
import { sanitizeTemplates } from '../services/projects/templates.js'
import { createProject } from '../services/projects/create-project-service.js'
import { bindProjectToApp } from '../services/projects/bind-project.js'
import { createMpsAppCreator, MpsAuthError } from '../services/mps/index.js'
import type { CreateProjectInput } from '../services/projects/types.js'
import {
  loadWorkbenchSettings,
  saveWorkbenchSettings,
} from '../services/settings/index.js'

export type ProjectsIpcCtx = Pick<
  WorkbenchContext,
  | 'workspace'
  | 'windows'
  | 'senderPolicy'
  | 'projectsProvider'
  | 'projectTemplates'
  | 'customCreateProjectDialog'
  | 'customEditProjectDialog'
  | 'notify'
  | 'views'
  | 'auth'
  | 'mpsBaseUrl'
  | 'onSessionExpired'
>

export function registerProjectsIpc(input: IpcInput<ProjectsIpcCtx>): Disposable {
  /**
   * 模态对话框的父窗口。
   *
   * 不能直接用 `ctx.windows.mainWindow`：打开项目后主窗口会被 `hide()`（见
   * app.ts 的 setupProjectWindow），把模态框挂在隐藏窗口上，Windows 会弹出一个
   * **看不见但阻塞输入**的对话框 —— 表现就是"新建小程序后客户端卡死"。
   *
   * 优先用发起请求的那个窗口（用户正在看的），其次任一可见窗口，最后才回落到
   * 主窗口（此时它至少是可见的，因为项目窗口都关了）。
   */
  function dialogParent(
    ctx: ProjectsIpcCtx,
    event: { sender: Electron.WebContents },
  ): BrowserWindow | undefined {
    const sender = BrowserWindow.fromWebContents(event.sender)
    if (sender && !sender.isDestroyed() && sender.isVisible()) return sender
    const visible = BrowserWindow.getAllWindows().find(
      (win) => !win.isDestroyed() && win.isVisible(),
    )
    if (visible) return visible
    const main = ctx.windows.mainWindow
    return main && !main.isDestroyed() ? main : undefined
  }

  return new IpcRegistry(toIpcContextSource(input))
    .handleRouted(ProjectsChannel.List, (ctx) => {
      return ctx.workspace.listProjects()
    })
    .handleRouted(DialogChannel.OpenDirectory, async (ctx, event) => {
      const result = await dialog.showOpenDialog(dialogParent(ctx, event) ?? ctx.windows.mainWindow, {
        properties: ['openDirectory'],
        title: '选择小程序项目目录',
      })
      return result.canceled ? null : result.filePaths[0]
    })
    .handleRouted(ProjectsChannel.Add, async (ctx, event, ...args: unknown[]) => {
      const [dirPath] = validate(ProjectsChannel.Add, ProjectsAddSchema, args)
      const dirError = await ctx.workspace.validateProjectDir(dirPath)
      if (dirError) {
        await dialog.showMessageBox(dialogParent(ctx, event) ?? ctx.windows.mainWindow, {
          type: 'error',
          title: '无法导入项目',
          message: '该目录不是有效的小程序项目',
          detail: dirError,
          buttons: ['确定'],
        })
        throw new Error(dirError)
      }
      const duplicate = await ctx.workspace.hasProject(dirPath)
      const project = await ctx.workspace.addProject(dirPath)
      if (duplicate) {
        await dialog.showMessageBox(dialogParent(ctx, event) ?? ctx.windows.mainWindow, {
          type: 'info',
          title: '项目已存在',
          message: '该项目已在列表中',
          detail: dirPath,
          buttons: ['确定'],
        })
      }
      // Imported project's own detected type wins over whatever category the
      // sidebar happened to be showing — the list would otherwise stay on
      // the old category and hide the project that was just added. Drives
      // both halves: the main-window list filter (existing notify channel,
      // same one the sidebar's own click uses) and the sidebar rail's own
      // highlight (a push down through its narrow bridge — the rail has no
      // other way to learn about a selection that didn't originate from its
      // own click).
      const importedCategory = project.type ?? 'miniprogram'
      ctx.notify.hostSidebarCategorySelected(importedCategory)
      ctx.views.hostSidebar.send('project-category-forced', { category: importedCategory })
      return project
    })
    .handleRouted(ProjectsChannel.Remove, (ctx, _event, ...args: unknown[]) => {
      const [dirPath] = validate(ProjectsChannel.Remove, ProjectsRemoveSchema, args)
      return ctx.workspace.removeProject(dirPath)
    })
    .handleRouted(ProjectsChannel.Update, (ctx, _event, ...args: unknown[]) => {
      const [dirPath, patch] = validate(
        ProjectsChannel.Update,
        ProjectsUpdateSchema,
        args,
      )
      return ctx.workspace.updateProject(dirPath, patch)
    })
    // ── template catalog + create flow ──
    .handleRouted(ProjectsChannel.ListTemplates, (ctx) => {
      // Sanitize at the IPC boundary: `generate` is a function and the
      // structured-clone algorithm Electron uses for invoke would otherwise
      // throw "could not be cloned" before the renderer ever sees it.
      return sanitizeTemplates(ctx.projectTemplates ?? [])
    })
    .handleRouted(ProjectsChannel.OpenCreateDialog, async (ctx) => {
      if (!ctx.customCreateProjectDialog) return null
      const sanitized = sanitizeTemplates(ctx.projectTemplates ?? [])
      return await ctx.customCreateProjectDialog({
        parentWindow: ctx.windows.mainWindow,
        templates: sanitized,
      })
    })
    .handleRouted(ProjectsChannel.OpenEditDialog, async (ctx, _event, ...args: unknown[]) => {
      if (!ctx.customEditProjectDialog) return null
      const [dirPath] = validate(
        ProjectsChannel.OpenEditDialog,
        ProjectsOpenEditDialogSchema,
        args,
      )
      // Read from the workspace, not the renderer's args — the host sees
      // devtools' own authoritative record, never a client-supplied one.
      const project = (await ctx.workspace.listProjects()).find((p) => p.path === dirPath)
      if (!project) throw new Error(`No such project: ${dirPath}`)
      const result = await ctx.customEditProjectDialog({
        parentWindow: ctx.windows.mainWindow,
        project,
      })
      // Wrapped in `{ result }` so `null` on the wire means ONLY "no hook
      // configured" (renderer falls back to the built-in dialog). A hook that
      // ran and was cancelled resolves `result: null`, which the renderer
      // must treat as "do nothing" — otherwise a cancelled host dialog would
      // fall through into the built-in one right behind it.
      return { result }
    })
    .handleRouted(ProjectsChannel.Create, async (ctx, event, ...args: unknown[]) => {
      // We deliberately don't run this through zod yet — the input shape is
      // wide (any template can stash arbitrary `extra` fields) and the
      // service does its own per-field validation. Bound size to keep this
      // a cheap DoS guard.
      const [raw] = args
      if (!raw || typeof raw !== 'object') {
        throw new Error('projects:create expects a CreateProjectInput object')
      }
      const input = raw as CreateProjectInput
      // 新建 = 服务端新增一个 appId。登录门启用时必须先拿到会话；单机模式
      // （ctx.auth 为 null）才允许纯本地创建。
      let createRemoteApp: ((name: string) => Promise<string>) | undefined
      if (ctx.auth) {
        const session = ctx.auth.current()
        if (!session) throw new Error('未登录，无法在服务端创建应用')
        const creator = createMpsAppCreator({
          baseUrl: ctx.mpsBaseUrl ?? `${ctx.auth.baseUrl()}/mps`,
          token: session.token,
        })
        createRemoteApp = (name: string) => creator.createApp(name)
      }
      let project
      try {
        project = await createProject(input, {
          templates: ctx.projectTemplates ?? [],
          projectsProvider: ctx.projectsProvider,
          createRemoteApp,
        })
      } catch (err) {
        // Mirror the Add flow: surface scaffold failures (invalid name,
        // non-empty target dir, missing template, remote backend reject,
        // …) as a native dialog so users see *why* the create silently
        // fizzled. The renderer's catch then just bails out.
        //
        // 父窗口必须是**可见**的那个：打开项目后主窗口是隐藏的，把模态框挂在
        // 隐藏窗口上会变成"看不见但阻塞输入"的假死（用户报的"新建小程序后卡死"）。
        await dialog.showMessageBox(dialogParent(ctx, event) ?? ctx.windows.mainWindow, {
          type: 'error',
          title: '创建项目失败',
          message: '无法创建项目',
          detail: err instanceof Error ? err.message : String(err),
          buttons: ['确定'],
        })
        throw err
      }
      // Remember the parent directory so the next open of the create dialog
      // pre-fills it — the dialog now collects the parent, not the full path.
      try {
        const settings = loadWorkbenchSettings()
        const newBase = input.parentDir?.trim()
          ? input.parentDir.trim()
          : input.path
            ? path.dirname(input.path)
            : ''
        if (newBase && settings.lastCreateBaseDir !== newBase) {
          saveWorkbenchSettings({ ...settings, lastCreateBaseDir: newBase })
        }
      } catch (err) {
        console.warn('[projects:create] failed to persist lastCreateBaseDir', err)
      }
      return project
    })
    // 我负责的服务端应用：登录了才查，未登录返回空列表（列表本身不报错）。
    //
    // 失败**必须带回原因**：以前这里只 `console.warn` 然后返回 `[]`，界面表现是
    // "登录正常、头像正常，但一个线上应用都没有" —— 用户完全看不出是地址配错了
    // （例如主服务填 8085、mps 实际在 8092，回落到 `{baseUrl}/mps` 就是 404）。
    .handleRouted(ProjectsChannel.ListRemote, async (ctx) => {
      const session = ctx.auth?.current()
      if (!session) return { apps: [], mpsBaseUrl: null }
      const mpsBaseUrl = ctx.mpsBaseUrl ?? `${ctx.auth!.baseUrl()}/mps`
      const creator = createMpsAppCreator({ baseUrl: mpsBaseUrl, token: session.token })
      try {
        return { apps: await creator.listApps(), mpsBaseUrl }
      } catch (err) {
        // 会话失效：交给统一的恢复流程（清会话 + 回登录窗口），不要静默吞掉 ——
        // 否则界面停在项目列表，用户只看到"登录已过期"却没有任何入口重新登录。
        if (err instanceof MpsAuthError) {
          ctx.onSessionExpired?.()
          return { apps: [], mpsBaseUrl }
        }
        // 其它错误（服务端不可达、地址配错）不挡住本地项目列表，但要把原因带回去。
        // 必须带上**实际请求的地址**：404 本身不说明任何问题，用户看到
        // `http://10.0.8.43:8085/mps` 才知道是 mps 地址没填（本地在 8092）。
        console.warn('[projects:listRemote] failed:', err)
        const reason = err instanceof Error ? err.message : String(err)
        return {
          apps: [],
          mpsBaseUrl,
          error: `${reason}（请求地址：${mpsBaseUrl}/v1/dev/app/list）`,
        }
      }
    })
    .handleRouted(ProjectsChannel.BindRemote, async (ctx, _event, ...args: unknown[]) => {
      const [raw] = args
      if (!raw || typeof raw !== 'object') {
        throw new Error('projects:bindRemote expects { appId, dirPath }')
      }
      const input = raw as { appId?: unknown; dirPath?: unknown }
      return await bindProjectToApp(
        {
          appId: typeof input.appId === 'string' ? input.appId : '',
          dirPath: typeof input.dirPath === 'string' ? input.dirPath : '',
        },
        { projectsProvider: ctx.projectsProvider },
      )
    })
    .handleRouted(ProjectsChannel.GetCreateDefaults, () => {
      // Fallback chain: persisted last parent → user's Documents → home.
      // Documents covers the common "我把项目都放在 Documents/ 下" case for
      // first-time users on macOS; home is just a safe final fallback.
      const settings = loadWorkbenchSettings()
      const baseDir =
        settings.lastCreateBaseDir ??
        safeAppPath('documents') ??
        safeAppPath('home') ??
        ''
      return { baseDir }
    })
}

function safeAppPath(name: 'documents' | 'home'): string | null {
  try {
    return app.getPath(name)
  } catch {
    return null
  }
}

export const projectsModule: WorkbenchModule = {
  setup: (ctx) => registerProjectsIpc(ctx),
}
