import { setupCdpPort, pinUserDataDir, registerDifileScheme, setupLocale, suppressInsecureCspWarnings } from './bootstrap.js'
import { installMaxListenersWarningDiagnostic } from './max-listeners-diagnostic.js'

import { app, BrowserWindow, dialog, Menu, session } from 'electron'
import { DEFAULT_APP_NAME } from '../../shared/brand.js'
import { AuthChannel } from '../../shared/ipc-channels.js'
import type { UpdateInfo, WorkbenchAppConfig } from '../../shared/types.js'
import { createAuthService, type AuthService, type AuthSession } from '../services/auth/index.js'
import { createLoginWindow } from '../windows/login-window/index.js'
import type {
  SimulatorUiExtensionHandle,
  SimulatorUiExtensionRegistration,
} from '../../shared/simulator-ui.js'
import type { SimulatorApiHandler } from '../services/simulator/custom-apis.js'
import { rendererDir as defaultRendererDir } from '../utils/paths.js'
import {
  loadWorkbenchSettings,
  pickSelectedId,
  resolveMpsBaseUrl,
  resolveServerEndpoints,
  sanitizeServerProfiles,
  saveWorkbenchSettings,
} from '../services/settings/index.js'
import { registerAuthServerHandlers, type AuthServerBridge, type AuthServersState } from '../ipc/auth.js'
import { createServerSettingsWindow } from '../windows/server-settings-window/index.js'
// eslint-disable-next-line no-restricted-syntax -- grandfathered(workbench-context): shrink-only
import type { WorkbenchContext } from '../services/workbench-context.js'
import { createAppServices, registerTrustedWindow } from '../services/app-services.js'
import { createWindowContextRouter, type WindowContextRouter } from '../services/window-contexts/context-router.js'
import { createInternalDevtoolsWindow } from '../windows/internal-devtools-window/index.js'
import {
  registerAppIpc,
  registerInternalDevtoolsIpc,
  registerGitIpc,
  registerTooltipIpc,
  registerProjectCreateIpc,
  registerDevicePickerIpc,
  registerQuickUploadIpc,
  registerViewsIpc,
  registerDeviceDebugIpc,
} from '../ipc/index.js'
import { registerProjectFsIpc } from '../ipc/project-fs.js'
import { registerAuthIpc } from '../ipc/auth.js'
import { setupSimulatorSessionPolicy } from '../services/views/simulator-session-policy.js'
import { setupCompileWorkerStandby } from '../services/compile-standby.js'
import { installThemeBackgroundSync } from '../utils/theme.js'
import { isAppQuitting } from './lifecycle.js'
import { applyTheme } from '../services/settings/index.js'
import type { AutomationServer } from '../services/automation/index.js'
import { SHARED_MINIAPP_PARTITION } from '../services/views/miniapp-partition.js'
import { setupSimulatorTempFiles } from '../services/simulator-temp-files/index.js'
import { UpdateManager, setActiveUpdateManager } from '../services/update/index.js'
import { toDisposable, DisposableRegistry, type Disposable } from '@dimina-kit/electron-deck/main'
import { IpcRegistry } from '../utils/ipc-registry.js'
import { createLauncherWindow, type ProjectRef, type ProjectWindow } from './project-window.js'
import { createProjectListSurface } from './project-list-surface.js'
import { createWorkbenchWindowManager } from './workbench-window.js'
import { registerModuleIpc, setupWindowModules } from './workbench-modules.js'
import { registerOpenProjectWindowIpc } from './open-project-ipc.js'
import { createUiExtensionTargets } from './ui-extension-targets.js'
import { installGlobalMirrors } from './global-mirrors.js'
import { installHostSidebarDefault } from './host-sidebar-default.js'
import { installMenu } from './menu-setup.js'
import {
  createOpenForMcp,
  createTargetForMcp,
  noteActiveMcpWindowChanged,
  setActiveMcpWindowResolver,
} from '../services/mcp/index.js'
import { setupAutomation, setupMcp } from './servers.js'
import { enableDevRendererAutoReload } from './window-events.js'
import { wireMainWindowEvents } from '../windows/main-window/index.js'

export { setupWindowModules } from './workbench-modules.js'

/**
 * Registers the workbench's IPC surface against the router, so each message is
 * answered with the context of the window it came from.
 */
function registerWorkbenchIpc(
  config: WorkbenchAppConfig,
  router: WindowContextRouter<WorkbenchContext>,
  context: WorkbenchContext,
  mainWindow: BrowserWindow,
  appRegistry: DisposableRegistry,
): void {
  appRegistry.add(registerAppIpc(router))
  // Sandboxed project file-system IPC (the renderer-side project:fs:* surface).
  appRegistry.add(registerProjectFsIpc(router))
  // Standalone internal (app-wide) DevTools debug window controller — the
  // independent floating CDP panel that debugs the whole Electron app (as
  // opposed to the right-panel CDP, which inspects only the user's
  // mini-program). Assembled before the IPC handler below so a request
  // arriving right after boot always finds it.
  // `isAppQuitting` lets the controller stop intercepting 'close' during a
  // real quit — its habitual preventDefault()+hide() would otherwise cancel
  // the quit itself and strand the process with a hidden window.
  // One per window (each debugs its own renderer), so it is parked on the
  // window's context registry, not the app's.
  context.internalDevtoolsWindow = createInternalDevtoolsWindow(mainWindow, { isAppQuitting })
  context.registry.add(toDisposable(() => context.internalDevtoolsWindow?.dispose()))
  // Unconditional (not a toggleable BUILTIN_MODULES entry): it's core dev
  // tooling, not a host-configurable feature.
  appRegistry.add(registerInternalDevtoolsIpc(router))
  // Unconditional (not a toggleable BUILTIN_MODULES entry): the tooltip
  // overlay is core UI chrome (every toolbar in this app relies on it), not a
  // host-configurable feature.
  appRegistry.add(registerTooltipIpc(router))
  // Unconditional: the project-create dialog is core UI chrome (the built-in
  // "新建项目" flow every host falls back to), not a host-configurable feature.
  appRegistry.add(registerProjectCreateIpc(router))
  // Unconditional for the same reason as the tooltip above: the device picker
  // is an overlay WebContentsView the simulator toolbar opens, and `ctx.views`
  // exists regardless of the `simulator` module toggle. A host that turns the
  // simulator off simply never renders the trigger.
  appRegistry.add(registerDevicePickerIpc(router))
  // 一键上传对话框：同样是原生 overlay 面板（工作台里的 DOM 弹窗会被模拟器/
  // 编辑器的 WCV 盖住）。无条件注册 —— 工具栏按钮始终在，不属于可开关模块。
  appRegistry.add(registerQuickUploadIpc(router))
  appRegistry.add(registerDeviceDebugIpc(router))
  // Unconditional (not a toggleable BUILTIN_MODULES entry): placement/host-
  // slot IPC has no real dependency on the simulator module — `ctx.views`
  // (ViewManager) is constructed unconditionally regardless of
  // `modules.simulator`, and host-sidebar in particular lives on the
  // project-list page, unrelated to the simulator webview. Every renderer
  // entry point also blocks its first render on `AllocatePlacementGeneration`
  // (see renderer-placement-generation.ts) — gating any of this behind the
  // simulator toggle would strand a host that disables it on the fatal
  // boot-failure page, or leave placement silently non-functional.
  appRegistry.add(registerViewsIpc(router))
  // 版本控制面板（Git GUI）的 git 通道。无条件注册：面板按钮始终在工具栏上，
  // 它不属于任何可开关的 host 模块；真正的鉴权/边界在 handler 的路径校验里。
  appRegistry.add(registerGitIpc(router))
  // Referer/CORS webRequest policy for the simulator runtime's sessions (shared
  // fallback + every per-project partition). Registered into the app registry so
  // its configurator + per-session listeners are torn down with the app —
  // re-creating the app never leaks a duplicate configurator, and a window
  // closing must not strip the policy off the sessions other windows still use.
  appRegistry.add(setupSimulatorSessionPolicy())
  // One process-wide listener that re-syncs every window's native
  // backgroundColor on theme change — windows otherwise keep the stale
  // creation-time color (see installThemeBackgroundSync).
  appRegistry.add(installThemeBackgroundSync())
  // Warm-standby compile worker: only meaningful for the devkit-backed
  // default adapter (a host-injected adapter has no devkit fork to adopt the
  // spare). Registered into the registry so the spare dies with the app.
  if (!config.adapter) appRegistry.add(setupCompileWorkerStandby(context))
  registerModuleIpc(config, router, appRegistry)
}

/**
 * 服务端环境桥：登录窗口（登录前）与设置页（登录后）都通过它读写环境列表。
 *
 * 写操作一次做三件事，顺序不能反：
 *  1. 落盘（下次启动直接用）；
 *  2. `auth.switchServer` 换登录地址并丢弃旧会话（token 与地址绑定）；
 *  3. 返回生效中的两个基址，调用方据此更新 context（mps 地址）。
 */
function createServerBridge(auth: AuthService): AuthServerBridge {
  return {
    get() {
      const settings = loadWorkbenchSettings()
      const endpoints = resolveServerEndpoints(settings) ?? {
        authBaseUrl: auth.baseUrl(),
        mpsBaseUrl: resolveMpsBaseUrl({ baseUrl: auth.baseUrl() }),
      }
      return {
        profiles: settings.server.profiles,
        selectedId: settings.server.selectedId,
        ...endpoints,
      }
    },
    save(input) {
      const settings = loadWorkbenchSettings()
      const profiles = sanitizeServerProfiles(input.profiles)
      const selectedId = pickSelectedId(profiles, input.selectedId)
      saveWorkbenchSettings({ ...settings, server: { profiles, selectedId } })
      const endpoints = resolveServerEndpoints(loadWorkbenchSettings()) ?? {
        authBaseUrl: auth.baseUrl(),
        mpsBaseUrl: resolveMpsBaseUrl({ baseUrl: auth.baseUrl() }),
      }
      auth.switchServer(endpoints.authBaseUrl)
      return { profiles, selectedId, ...endpoints }
    },
  }
}

/** 环境变化推给所有窗口：登录页的下拉据此刷新。 */
function broadcastServers(state: AuthServersState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    win.webContents.send(AuthChannel.ServersChanged, state)
  }
}

/** 单实例：重复点「维护」只聚焦已有的小窗。 */
let serverSettingsWindow: BrowserWindow | null = null

/**
 * 打开服务端环境维护小窗（登录页「维护」）。
 *
 * 该窗口的 IPC 用自己的一份 registry（sender 仅限本窗口），关闭即释放 —— 维护
 * 窗口在登录前就存在，不能借用任何"登录后才注册"的应用级通道。
 */
function openServerSettingsWindow(
  auth: AuthService,
  rendererDir: string,
  parent: BrowserWindow,
  servers: AuthServerBridge,
): void {
  if (serverSettingsWindow && !serverSettingsWindow.isDestroyed()) {
    serverSettingsWindow.focus()
    return
  }
  const win = createServerSettingsWindow(rendererDir, parent)
  serverSettingsWindow = win
  const registry = new IpcRegistry((sender) => sender === win.webContents)
  // 维护窗口只改环境，不涉及登录态本身；会话广播传空实现即可（真正的广播由
  // 登录窗口那份 registry 负责）。
  registerAuthServerHandlers(registry, auth, servers, () => {}, { broadcastServers })
  win.once('closed', () => {
    void registry.dispose()
    if (serverSettingsWindow === win) serverSettingsWindow = null
  })
}

/**
 * Prompt for an update before the login gate.
 *
 * A native dialog, not the project-list panel: at this point no project window
 * exists, so there is nothing to render a panel into. Declining is allowed
 * unless the manifest marks the update mandatory.
 */
async function promptUpdateBeforeLogin(
  info: UpdateInfo,
  manager: UpdateManager,
): Promise<void> {
  const buttons = info.mandatory ? ['立即更新'] : ['立即更新', '稍后']
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: '发现新版本',
    message: `新版本 ${info.version} 可用`,
    detail: info.releaseNotes?.trim() || '建议更新到最新版本。',
    buttons,
    defaultId: 0,
    cancelId: buttons.length - 1,
    noLink: true,
  })
  if (response !== 0) return

  const outcome = await manager.checkAndInstallSilently()
  if (outcome.status === 'installed') return
  await dialog.showMessageBox({
    type: 'error',
    title: '更新失败',
    message: outcome.error ?? '无法完成更新，请稍后重试',
    buttons: ['确定'],
    noLink: true,
  })
}

/**
 * 显示登录窗口并等待登录成功。
 *
 * 登录 IPC 在这里临时注册（而不是走 `registerWorkbenchIpc`）：此时还没有任何
 * 窗口 context，登录窗口也不属于任何项目。登录成功后立刻注销，避免登录窗口
 * 关闭后仍留着一个能改登录态的通道。
 *
 * 用户直接关掉登录窗口 = 放弃登录，整个应用退出。
 */
async function waitForLogin(
  auth: AuthService,
  rendererDir: string,
  appRegistry: DisposableRegistry,
  servers?: AuthServerBridge,
): Promise<void> {
  const loginWindow = createLoginWindow(rendererDir)
  const broadcast = (session: AuthSession | null): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue
      win.webContents.send(AuthChannel.SessionChanged, session)
    }
  }

  await new Promise<void>((resolve, reject) => {
    const registry = new IpcRegistry((sender) => sender === loginWindow.webContents)
    registry.handle(AuthChannel.GetSession, () => auth.current())
    registry.handle(AuthChannel.GetLastUsername, () => auth.lastUsername())
    // 登录前也要能选/维护服务端环境：同一套校验与切换逻辑（见 registerAuthServerHandlers）。
    if (servers) {
      registerAuthServerHandlers(registry, auth, servers, broadcast, {
        openServersWindow: () => openServerSettingsWindow(auth, rendererDir, loginWindow, servers),
        broadcastServers,
      })
    }
    registry.handle(AuthChannel.Login, async (_event, credentials: unknown) => {
      const input = credentials as { username?: unknown; password?: unknown } | null
      const session = await auth.login({
        username: typeof input?.username === 'string' ? input.username : '',
        password: typeof input?.password === 'string' ? input.password : '',
      })
      broadcast(session)
      // 让渲染层先收到成功结果，再关窗。
      setImmediate(() => {
        if (!loginWindow.isDestroyed()) loginWindow.close()
        resolve()
      })
      return session
    })

    loginWindow.once('closed', () => {
      void registry.dispose()
      // 已登录（上面的 close 触发）→ resolve 已执行，这里是幂等的。
      if (!auth.current()) reject(new Error('login cancelled'))
    })
  }).catch((err) => {
    // 用户关窗放弃登录：直接退出，不留下一个没有主窗口的进程。
    app.quit()
    throw err
  })

  appRegistry.add(toDisposable(() => { /* 登录窗口已自行关闭 */ }))
}

/**
 * 会话失效后的恢复：清本地会话 → 关掉所有业务窗口 → 重新弹登录窗口。
 *
 * 为什么必须主动做：token 过期后所有 mps 请求都会 401，但界面还停在项目列表/工作台，
 * 用户只会看到"登录已过期"的报错，没有任何入口回到登录页。这里把用户送回登录窗口，
 * 登录成功后重新打开项目列表。
 *
 * 并发保护：多个请求可能同时 401，用 `recovering` 保证只走一次。
 */
function createSessionRecovery(
  auth: AuthService,
  rendererDir: string,
  appRegistry: DisposableRegistry,
  servers: AuthServerBridge | undefined,
  reopenList: () => Promise<void>,
): () => void {
  let recovering = false
  return () => {
    if (recovering) return
    recovering = true
    void (async () => {
      try {
        auth.invalidate()
        // 关掉除登录窗口外的所有窗口：工作台/项目列表都依赖已失效的会话。
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.close()
        }
        await waitForLogin(auth, rendererDir, appRegistry, servers)
        await reopenList()
      } catch (err) {
        console.warn('[auth] session recovery failed:', err)
        app.quit()
      } finally {
        recovering = false
      }
    })()
  }
}

export interface WorkbenchAppInstance {
  /** The project-list window. It stays open for the whole session. */
  mainWindow: BrowserWindow
  /** The project-list window's context. Workbench windows have their own. */
  context: WorkbenchContext
  /** jcgo 登录服务；未配置 `authBaseUrl` 时为 null。 */
  auth: AuthService | null
  /**
   * Open `project` in its own workbench window, or focus the window already
   * showing it. This is the only way a project is opened: the list window never
   * turns into a workbench.
   */
  openProjectWindow: (project: ProjectRef) => Promise<BrowserWindow>
  /** Every open workbench window, in the order they were opened. */
  projectWindows: () => ProjectWindow[]
  /**
   * Dispose every live window's WebContentsViews. Called at `before-quit`,
   * while the main loop is still healthy, so no view survives into Chromium's
   * native shutdown. Idempotent, and covers every window — a workbench window's
   * views hold the MessagePorts that segfault if torn down natively.
   */
  disposeViews: () => void
  /** Gated custom-IPC registration surface; admits every workbench window. */
  readonly ipc: IpcRegistry
  /** Adds a host-owned BrowserWindow to the trusted-sender set. */
  registerTrustedWindow: (win: BrowserWindow) => Disposable
  /** Registers a simulator custom API into this context's registry. */
  registerSimulatorApi: (name: string, handler: SimulatorApiHandler) => Disposable
  /** Registers a downstream renderer extension for the simulator device UI. */
  registerSimulatorUiExtension: (
    registration: SimulatorUiExtensionRegistration,
  ) => SimulatorUiExtensionHandle
  automationServer?: AutomationServer
  updateManager?: UpdateManager
  dispose: () => Promise<void>
}

/**
 * Pre-ready bootstrap side effects (app name, CDP port, CSP suppression,
 * privileged scheme). MUST run before `app.whenReady()`. Extracted so the `RuntimeBackend.beforeReady` hook (which launch()
 * routes through) runs it before the framework awaits app.whenReady().
 */
export function runDevtoolsBootstrap(config: WorkbenchAppConfig = {}): void {
  // Pin userData BEFORE the rename: `setName` is what would otherwise move it.
  pinUserDataDir()
  // Lock the visible app name BEFORE app.whenReady so the dock label, ⌘-Tab
  // card and macOS app-menu first item read the brand in dev + packaged.
  try { app.setName(config.appName ?? DEFAULT_APP_NAME) } catch { /* electron stub in tests */ }
  // 界面语言必须在 ready 之前定下来（Chromium 只读一次）。
  setupLocale()
  setupCdpPort()
  // Dev-only: silence Electron Insecure-CSP warning; no-op when packaged.
  suppressInsecureCspWarnings()
  // Dev-only: decode any MaxListenersExceededWarning to the concrete wc that
  // tripped it (id/type/url), so a stray listener accrual is pinned rather than
  // guessed. Registered once, pre-ready; harmless if it never fires.
  if (!app.isPackaged) installMaxListenersWarningDiagnostic()
  // Privileged scheme registration must run before app.whenReady (else throws).
  registerDifileScheme()
  // The embedded workbench editor (the sole devtools editor) needs
  // SharedArrayBuffer for the TS web ext-host's project-wide IntelliSense.
  // Electron can't flip crossOriginIsolated (electron#35905), but this switch
  // provides SAB independently; it is purely additive (no COEP leak into
  // simulator/console WCVs).
  try { app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer') } catch { /* electron stub in tests */ }
}

/**
 * Domain runtime assembly — the post-whenReady body. Builds the app-wide
 * services and the context router, opens the project window, registers IPC
 * against the router, stands up simulator/storage/CDP/native-host services, and
 * returns the fat {@link WorkbenchAppInstance}. Extracted so the v2
 * `RuntimeBackend.assemble` reuses the exact same body (parity by shared
 * implementation, not behavioural re-creation).
 */
export async function createDevtoolsRuntime(
  config: WorkbenchAppConfig = {},
  /**
   * Fired the instant the `WorkbenchAppInstance` exists — BEFORE `config.onSetup`
   * is awaited below, which may run arbitrarily long host code (including
   * loading the host-toolbar, which opens a live MessagePort). A caller that
   * only learns `instance` from this function's return value would not see it
   * until `onSetup` resolves, leaving a window where an app-quit teardown hook
   * has nothing to dispose yet a live toolbar port already exists.
   */
  onInstanceCreated?: (instance: WorkbenchAppInstance) => void,
): Promise<WorkbenchAppInstance> {
  // Self-gate on Electron readiness: this builds a BrowserWindow immediately, so
  // it must run after `app.whenReady()`. The framework backend path already
  // awaited it (idempotent no-op here); this guards any direct caller against
  // constructing Electron resources before ready.
  await app.whenReady()

  applyTheme(loadWorkbenchSettings().theme)

  const rendererDir = config.rendererDir ?? defaultRendererDir

  // App-wide, built once: the project list, the templates, the trusted-sender
  // ledger and the host's simulator APIs are properties of the application, not
  // of any single window.
  const appServices = createAppServices({
    // The host-supplied ProjectsProvider / template types in `shared/types`
    // are structurally compatible with the main-process equivalents —
    // these casts are safe; we re-narrow at the workspace-service /
    // create-project-service boundary.
    projectsProvider: config.projectsProvider as
      | import('../services/projects/types.js').ProjectsProvider
      | undefined,
    projectTemplates: config.projectTemplates as
      | import('../services/projects/types.js').ProjectTemplate[]
      | undefined,
    builtinTemplates: config.builtinTemplates,
  })
  const router = createWindowContextRouter<WorkbenchContext>()

  // App-lifetime registry. `ipcMain.handle` is a process-wide singleton per
  // channel, so the IPC surface is registered exactly once and answers
  // whichever window a message came from. Keeping it OFF the launcher
  // context's registry is what lets the user close the project list without
  // stripping every handler out from under the workbench windows still open.
  const appRegistry = new DisposableRegistry()

  // ── 登录门 ────────────────────────────────────────────────────────────
  // 配了 authBaseUrl 就先开登录窗口，登录成功才建项目列表窗口。登录态由主进程
  // 单例持有，两个窗口读同一份（见 services/auth）。
  const auth = config.authBaseUrl
    ? createAuthService({ baseUrl: config.authBaseUrl })
    : null
  const serverBridge = auth ? createServerBridge(auth) : undefined

  // ── 更新检查（登录之前）──────────────────────────────────────────────
  // Started BEFORE the login gate on purpose: the update manifest is public,
  // so a user stuck on an old build must be able to upgrade without first
  // logging in — otherwise a login bug in that old build would strand them
  // forever. The prompt is a native dialog rather than the project-list panel
  // because no project window exists yet at this point.
  //
  // `instance` / `context` do not exist yet, so the manager is held locally
  // and attached to the instance once the launcher window is built.
  let earlyUpdateManager: UpdateManager | null = null
  if (config.updateChecker) {
    earlyUpdateManager = new UpdateManager({
      checker: config.updateChecker,
      showUpdatePanel: (info) => {
        void promptUpdateBeforeLogin(info, earlyUpdateManager!)
      },
      notifyDownloadProgress: () => {},
      hideUpdatePanel: () => {},
      checkInterval: config.updateOptions?.checkInterval,
      initialDelay: config.updateOptions?.initialDelay,
      getCurrentVersion: config.updateOptions?.getCurrentVersion,
    })
    setActiveUpdateManager(earlyUpdateManager)
    appRegistry.add(() => {
      setActiveUpdateManager(null)
      return earlyUpdateManager!.dispose()
    })
  }

  if (auth) {
    // 上次的会话还在（且服务端仍认）就直接跳过登录窗口。
    await auth.restore()
    if (!auth.current()) {
      await waitForLogin(auth, rendererDir, appRegistry, serverBridge)
    }
  }

  const launcher = createLauncherWindow({ config, rendererDir, appServices, router })
  const { window: mainWindow, context } = launcher
  // 服务端对接的三个依赖挂在应用级 context 上：登录会话（主进程单例）+ mps 基址。
  // 单机模式（未配 authBaseUrl）时 auth 为 null，新建走纯本地路径。
  // mps 地址每次按当前设置重新解析：登录窗口里可能刚切换过环境，config 里那份
  // 是启动时的快照，已经过期。
  context.auth = auth
  context.mpsBaseUrl = resolveServerEndpoints(loadWorkbenchSettings())?.mpsBaseUrl ?? config.mpsBaseUrl
  // 会话失效（401）→ 清会话 + 回登录窗口。必须在建项目列表之前挂上，否则列表首次
  // 拉取服务端应用时就会 401 而无人处理。
  if (auth) {
    context.onSessionExpired = createSessionRecovery(
      auth,
      rendererDir,
      appRegistry,
      serverBridge,
      async () => {
        // 重新登录成功后把项目列表窗口显示出来（恢复流程关掉了所有窗口）。
        if (!mainWindow.isDestroyed()) {
          mainWindow.show()
          mainWindow.focus()
        }
      },
    )
  }
  const projectList = createProjectListSurface({ window: mainWindow, context })

  registerWorkbenchIpc(config, router, context, mainWindow, appRegistry)

  // 登录态 IPC：应用级，任何受信窗口都能读/改。登录窗口自己那份临时注册已在
  // waitForLogin 里注销，这里接管后续（侧边栏头像、退出登录）。
  if (auth) {
    appRegistry.add(registerAuthIpc({
      auth,
      senderPolicy: (sender) => router.resolve(sender) !== null,
      servers: serverBridge,
      broadcast: (session) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.isDestroyed() || win.webContents.isDestroyed()) continue
          win.webContents.send(AuthChannel.SessionChanged, session)
        }
      },
    }))
  }
  // No `setupWindowModules` here: the only per-window module is the simulator's
  // bridge router, and the project list runs no mini-app — it has no simulator,
  // no service host and no page stack. Installing one here would also claim the
  // process-global `dmb:*` invoke channels before the first workbench window
  // could. `installGlobalMirrors` skips the console/diagnostics mirrors when the
  // router never ran, so the list window keeps its own internal DevTools.
  installGlobalMirrors(context, mainWindow)

  // Wire the simulator-side difile:// protocol handler + temp-file IPC
  // before host onSetup so any host-driven simulator boot sees the
  // protocol live. The module installs its own narrow sender-policy
  // (simulator-session-only) — see file header — because the default
  // workbench policy intentionally rejects the simulator <webview>.
  const simSession = session.fromPartition(SHARED_MINIAPP_PARTITION)
  appRegistry.add(setupSimulatorTempFiles(simSession))

  // Gated custom-IPC surface for the host. Admits any sender the router places
  // in a live window, so a host channel invoked from a workbench window is
  // answered the same as one invoked from the list — binding it to the
  // launcher's own policy would reject every workbench renderer.
  const hostIpc = new IpcRegistry((sender) => router.resolve(sender) !== null)
  appRegistry.add(hostIpc)

  // Host-registered simulator UI extensions are app-level, but an extension can
  // only live in a project window, so the ledger keeps one copy per window.
  const uiExtensions = createUiExtensionTargets<WorkbenchContext>({
    projectWindows: () => workbenchWindows.list().map((pw) => pw.context),
    activeWindow: () => workbenchWindows.activeContext(),
  })

  // The open-project IPC is registered below, well before `config.onSetup` is
  // awaited, so a renderer that races ahead can ask for a project window while
  // the host is still wiring its extensions up. Those opens park on `ready`
  // instead of producing a window the host never got to extend.
  let markReady!: (setup: Promise<void>) => void
  const ready = new Promise<void>((resolve) => { markReady = resolve })
  // The parked open reports an onSetup failure to whoever asked for the
  // window; this keeps the rejection handled when nobody ever asks.
  void ready.catch(() => {})

  const workbenchWindows = createWorkbenchWindowManager({
    config,
    rendererDir,
    appServices,
    router,
    ready,
    // Not wrapped in try/catch the way `onBeforeClose` is: this hook runs on
    // the way IN, so a host that could not configure the window has no window
    // worth keeping — the manager tears it down and the error reaches the
    // caller.
    setupProjectWindow: async (opened, project) => {
      // 项目窗口的 context 是新建的，`auth` / `mpsBaseUrl` 不会自动继承 —— 而 Git
      // 面板（初始化仓库、上传、发布）跑在项目窗口里，必须能拿到登录会话与 mps 地址。
      // 不补这一步，`git:init` 会走「未登录」分支：不请求服务端、不建令牌、不挂 origin。
      opened.context.auth = auth
      opened.context.mpsBaseUrl =
        resolveServerEndpoints(loadWorkbenchSettings())?.mpsBaseUrl ?? config.mpsBaseUrl
      await config.setupProjectWindow?.(instance, {
        path: project.path,
        name: project.name,
        window: opened.window,
        context: opened.context,
      })
      // 打开项目后隐藏项目列表：工作台窗口是用户此刻要看的界面，两个窗口并排
      // 只会让人分不清哪个是「当前项目」。关闭最后一个工作台时
      // `onBeforeClose` 会把列表窗口重新显示出来。
      if (!mainWindow.isDestroyed() && mainWindow.isVisible()) mainWindow.hide()
    },
    setupWindowModules: (ctx) => {
      setupWindowModules(config, ctx)
      uiExtensions.attachTo(ctx)
    },
    // MCP's CDP connections are aimed at the active project window and have to
    // follow it when the user moves.
    onActiveContextChanged: noteActiveMcpWindowChanged,
    onBeforeClose: async (closing, project) => {
      try {
        await config.onBeforeClose?.(instance, {
          path: project.path,
          name: project.name,
          window: closing.window,
          context: closing.context,
        })
      } catch (err) {
        // The host gets to react to the close, not to cancel it: revealing the
        // list window below is what keeps something on screen, and it must not
        // be skipped because host code threw.
        console.error('[workbench] host onBeforeClose hook failed:', err)
      }
      // The closing window keeps its place in the manager's list until its
      // teardown finishes, so "the last project" means no OTHER window is
      // open. The list window may be hidden behind it (see the close handler
      // below) — leaving it hidden strands the user with a running app and
      // nothing on screen.
      if (workbenchWindows.list().every((pw) => pw === closing)) projectList.revealProjectList()
    },
  })

  // Menu, automation and MCP drive whatever project the user is working in, so
  // they read the active WORKBENCH context, resolved per call — never the list
  // window, which owns no session. With no project open they fall back to the
  // launcher context, whose `hasActiveSession()` is false, while MCP's CDP
  // targets and native-host state live in the window itself: null instead.
  const activeProjectContext = (): WorkbenchContext => workbenchWindows.activeContext() ?? context
  setActiveMcpWindowResolver(() => workbenchWindows.activeContext())
  appRegistry.add(toDisposable(() => setActiveMcpWindowResolver(() => null)))
  installMenu(config, mainWindow, activeProjectContext, projectList.revealProjectList)

  appRegistry.add(registerOpenProjectWindowIpc(router, (project) => workbenchWindows.open(project)))

  const instance: WorkbenchAppInstance = {
    mainWindow,
    context,
    auth,
    ipc: hostIpc,
    // The manager started before the login gate; hand it to the instance so
    // the rest of the app (settings window, menu) can reach it.
    ...(earlyUpdateManager ? { updateManager: earlyUpdateManager } : {}),
    // `awaitReady: false`: `ready` only resolves once `config.onSetup` itself
    // settles (`markReady(setup)` below), so a host that calls
    // `instance.openProjectWindow` FROM WITHIN its own `onSetup` would
    // otherwise deadlock — `open()` awaiting `ready` while `ready` awaits the
    // very `onSetup` call that is awaiting `open()`. The renderer-facing IPC
    // path (`registerOpenProjectWindowIpc` above) keeps the default: a
    // renderer racing ahead of `onSetup` still has to park.
    openProjectWindow: (project: ProjectRef) => workbenchWindows.open(project, { awaitReady: false }),
    projectWindows: () => workbenchWindows.list(),
    disposeViews: () => {
      for (const ctx of router.list()) ctx.views.disposeAll()
    },
    // Return the registry wrapper, not the raw disposable: disposing the
    // wrapper splices the registry entry out AND drives the underlying
    // teardown, so a single dispose leaves no dead entry behind.
    // App-level: the trusted-sender ledger and the simulator API map are
    // shared by every window, so they outlive any one of them.
    registerTrustedWindow: (win: BrowserWindow) =>
      appRegistry.add(registerTrustedWindow(appServices, win)),
    // Simulator APIs live in the ONE registry AppServices owns, which every
    // window's context points at, so a single registration serves every
    // window — including windows opened later, since the service host reads
    // the registered names off it when it spawns. The disposer therefore
    // belongs to the app: parking it on a window would let that window's close
    // delete the handler out from under every other open window.
    registerSimulatorApi: (name: string, handler: SimulatorApiHandler) =>
      appRegistry.add(toDisposable(appServices.simulatorApis.register(name, handler))),
    registerSimulatorUiExtension: (registration) => uiExtensions.register(registration),
    dispose: async () => {
      await workbenchWindows.disposeAll()
      await launcher.dispose()
      await appRegistry.dispose()
    },
  }
  onInstanceCreated?.(instance)

  // Built-in simulator APIs: devtools-supplied wx.* implementations that run
  // in the main process. Hosts can override any of these in their onSetup by
  // re-registering the same name (last-write-wins on the Map).
  instance.registerSimulatorApi('login', async () => {
    return 'hello'
  })

  installHostSidebarDefault({
    ...context,
    getAuthSession: () => auth?.current() ?? null,
    onAuthMenuRequested: () => {
      const session = auth?.current()
      if (!session) return
      const menu = Menu.buildFromTemplate([
        {
          label: `${session.user.nickName || session.user.userName}${session.user.deptName ? ` · ${session.user.deptName}` : ''}`,
          enabled: false,
        },
        { type: 'separator' },
        {
          label: '退出登录',
          click: () => {
            void auth?.logout().then(() => {
              // 回到登录窗口：关掉所有窗口，重新走一遍启动流程。
              for (const win of BrowserWindow.getAllWindows()) {
                if (!win.isDestroyed()) win.close()
              }
              app.relaunch()
              app.exit(0)
            })
          },
        },
      ])
      // 不传 x/y：原生菜单在鼠标当前位置弹出，正好贴着刚点的头像。
      // 硬算坐标会随窗口位置/DPI 漂移，且侧边栏是独立 WebContentsView，
      // 它的 bounds 与主窗口坐标系的换算没有必要在这里重复一遍。
      menu.popup({ window: mainWindow })
    },
    onLogoutRequested: () => {
      if (!auth) return
      void auth.logout().then(() => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.close()
        }
        app.relaunch()
        app.exit(0)
      })
    },
  }, rendererDir)

  // Run inside an async IIFE so a hook that throws SYNCHRONOUSLY still settles
  // `ready` — leaving it pending would park every queued open forever, and
  // `disposeAll()` waits on those queues.
  const setup = (async () => { await config.onSetup?.(instance) })()
  markReady(setup)
  await setup

  const automation = await setupAutomation(instance, activeProjectContext, router)
  if (automation) appRegistry.add(automation)
  const mcp = setupMcp({
    currentProject: createTargetForMcp({
      list: () => workbenchWindows.list(),
      activeContext: activeProjectContext,
      // `close()` (not `destroy()`) so the window's own close handling runs the
      // same teardown a user-driven close does.
      close: (window) => { if (!window.isDestroyed()) window.close() },
    }),
    openProjectWindow: createOpenForMcp(workbenchWindows),
    // Preview commands act on the project window the user is in; the launcher
    // context owns no simulator, so a call with no project open reports that.
    activePreviewContext: activeProjectContext,
    // Upload needs the login session and the mps address of the CURRENT
    // environment: the user can switch servers while a client is connected.
    currentSession: () => auth?.current() ?? null,
    mpsBaseUrl: () =>
      resolveServerEndpoints(loadWorkbenchSettings())?.mpsBaseUrl ?? config.mpsBaseUrl ?? '',
  })
  appRegistry.add(mcp)

  // The list window opens no project, so its close needs none of the workbench
  // teardown: just unregister its context, or a recycled `webContents.id`
  // could later resolve to a destroyed window.
  context.registry.add(wireMainWindowEvents(mainWindow, {
    context,
    onResize: () => context.views.repositionAll(),
    onClose: (e) => {
      if (isAppQuitting()) return
      // With projects still open, this window must survive its own close
      // button: it is the only way back to the project list, and the
      // app-level IPC it registered cannot be registered again on a
      // replacement window. Hide it — every path back calls
      // `projectList.revealProjectList()`, including the last project window
      // closing.
      if (workbenchWindows.list().length > 0) {
        e.preventDefault()
        mainWindow.hide()
        return
      }
      void launcher.dispose()
    },
  }))

  // macOS keeps the app running with no window on screen. Clicking the dock
  // icon then has to bring something back, and the project list is the app's
  // home — a workbench window only exists for a project the user already
  // chose.
  const onActivate = (): void => {
    if (mainWindow.isDestroyed()) return
    if (mainWindow.isVisible()) return
    if (workbenchWindows.list().some((pw) => !pw.window.isDestroyed() && pw.window.isVisible())) return
    projectList.revealProjectList()
  }
  app.on('activate', onActivate)
  appRegistry.add(toDisposable(() => { app.removeListener('activate', onActivate) }))

  appRegistry.add(enableDevRendererAutoReload(rendererDir))

  return instance
}
