import type { BrowserWindow, WebContents, WebContentsView } from 'electron'
import type { CompileModeChange } from '../workspace/compile-mode-store.js'
import {
  ProjectChannel,
  SessionChannel,
  SimulatorChannel,
  WindowChannel,
  WorkbenchSettingsChannel,
  EditorChannel,
  type EditorOpenFilePayload,
  type SimulatorToolbarState,
} from '../../../shared/ipc-channels.js'
import {
  SettingsChannel,
  PopoverChannel,
  TooltipChannel,
  ProjectCreateChannel,
  DevicePickerChannel,
  QuickUploadChannel,
  UpdateChannel,
  ViewChannel,
} from '../../../shared/ipc-channels-overlays.js'
import type { WorkbenchSettings } from '../settings/index.js'
import type { ProjectInfo, ProjectSettings, ProjectType } from '../projects/project-repository.js'
import type { UpdateInfo } from '../../../shared/types.js'

/**
 * Payload for the `project:status` event sent whenever compile status changes.
 */
export interface ProjectStatusPayload {
  status: string
  message: string
  /** True when the status update is emitted by the file-watcher rebuild loop. */
  hotReload?: boolean
  /** Freshly-read page list, carried on a hot-reload status so the launch dropdown stays current. Absent when the read failed or wasn't attempted. */
  pages?: string[]
  /** Present (`'dead'`) once the project's file watcher has stopped — saves no longer trigger an automatic rebuild. */
  watcher?: 'dead'
}

/**
 * Payload for the `session:runtimeStatus` push — the post-compile SESSION
 * lifecycle main tracks per `appSessionId` in bridge-router (`AppSession`
 * itself is main-private; this is the public projection). A successful
 * compile only means the resource tree exists; it says nothing about whether
 * the simulator actually booted — this closes that gap.
 */
export interface SessionRuntimeStatusPayload {
  appId: string
  phase: 'launching' | 'running' | 'launch-failed' | 'crashed'
  /**
   * Machine-readable cause, present on `'launch-failed'` and `'crashed'`:
   * `'timeout'` — the launch watchdog (`LAUNCH_TIMEOUT_MS`) expired before the
   * root page reported `domReady`; `'logic-bundle-unreachable'` — the
   * compiled `logic.js` could not be fetched/executed;
   * `'service-host-navigation-failed'` — the service-host window failed to
   * navigate to its spawn URL; `'service-host-crashed'` — the service host's
   * renderer process was gone. Plain `string` (not a literal union) so an
   * unrecognized future code degrades gracefully instead of a type error.
   */
  code?: string
  /** Human-readable detail, mirroring the short form of the matching `ctx.diagnostics` report. */
  reason?: string
  /**
   * Present on `'launching'` when `handleSpawn`'s page-mount gate
   * (`resolveRootPagePath`) substituted the resolved page for the request —
   * i.e. `SpawnResult.pageFallbackApplied` was true for this spawn.
   */
  pageFallback?: { requested: string; resolved: string }
}

/**
 * Payload for the `project:compileLog` push — one filtered dmcc log line.
 * `at` is stamped in the main process when the line is captured.
 */
export interface CompileLogPayload {
  at: number
  stream: 'stdout' | 'stderr'
  text: string
}

/**
 * Payload for the `settings:init` event sent into the embedded settings overlay
 * right after it is shown.
 */
export interface SettingsInitPayload {
  projectPath: string
  projectSettings: ProjectSettings
  /** Project facts for the 项目配置 tab; absent when no project is open. */
  projectInfo?: ProjectInfo
}

/**
 * Payload for the `devtoolsSettings:init` event sent into the standalone
 * workbench-settings window right after it becomes visible.
 */
export interface WorkbenchSettingsInitPayload {
  settings: WorkbenchSettings
}

/**
 * Unified entry point for every main → renderer event sent by the devtools
 * main process. Instead of calling `someWebContents.send(channel, payload)`
 * directly, every site goes through a typed method here so that channel names,
 * payload shapes and `isDestroyed()` guards live in exactly one place.
 *
 * Methods resolve their target `WebContents` lazily from references provided
 * at call time (or read from the owning context) and silently no-op when the
 * target is missing or already destroyed — the previous behaviour of every
 * scattered send site.
 */
export interface RendererNotifier {
  // ── Main window ──────────────────────────────────────────────────────────
  /** Broadcast project compile status transitions to the main renderer. */
  projectStatus(payload: ProjectStatusPayload): void
  /** Broadcast a session's post-compile runtime lifecycle to the main renderer. */
  sessionRuntimeStatus(payload: SessionRuntimeStatusPayload): void
  /** Push one per-line dmcc compile-log entry to the main renderer. */
  compileLog(payload: CompileLogPayload): void
  /** Ask the main renderer to navigate back to its landing screen. */
  windowNavigateBack(): void
  /**
   * Ask the main renderer to open a project (mount the project runtime and
   * start the compile), exactly as if the user clicked it in the list. The
   * renderer owns the open path — the simulator only mounts when the
   * ProjectRuntime component does — so main-side callers (MCP `project_open`)
   * push this instead of calling `workspace.openProject` directly.
   */
  windowOpenProject(payload: { name: string; path: string }): void
  /** Tell the main renderer the compile popover has been closed. */
  popoverClosed(): void
  /**
   * Push the open project's `CompileModeStore` after it advanced — via the
   * popover or any other command source. `relaunch` is true when the change
   * affects what is currently running, so the renderer restarts the
   * simulator with it.
   */
  compileModesChanged(change: CompileModeChange): void
  /**
   * Push a rejected `applyCompileModeCommand` (e.g. a failed persist). The
   * renderer surfaces this as a compile-status error without touching its
   * mirrored `compileModes`.
   */
  compileModesApplyFailed(payload: { message: string }): void
  /**
   * Push the reserved host-toolbar height to the main renderer so its toolbar
   * placeholder div resizes (closes the host-toolbar dynamic-height loop).
   */
  hostToolbarHeightChanged(height: number): void
  /**
   * Push the reserved host-sidebar width to the main renderer so its sidebar
   * placeholder div resizes, mirroring `hostToolbarHeightChanged` on the
   * inline axis.
   */
  hostSidebarWidthChanged(width: number): void
  /**
   * Push the project category selected in the host-sidebar's content to the
   * main renderer so `ProjectListScreen` filters `ProjectList` accordingly.
   */
  hostSidebarCategorySelected(category: ProjectType): void
  /**
   * 模拟器独立窗口状态变化（弹出 / 收回 / 用户关掉独立窗口）。
   * 渲染层据此复位工具栏按钮，而不是乐观更新。
   */
  simulatorDetachedChanged(detached: boolean): void
  /** 模拟器工具栏状态变化（设备 / 方向 / 缩放），推给两个窗口。 */
  simulatorToolbarStateChanged(state: SimulatorToolbarState): void
  /**
   * Ask the main renderer's Monaco editor to open a project file at a position.
   * Drives the "click a console file link → open in editor" pipeline.
   */
  editorOpenFile(payload: EditorOpenFilePayload): void
  /**
   * Relay a project-create-dialog submission from the overlay panel back to
   * the main renderer, which owns the scaffold flow (createProject + list
   * refresh) — the panel only collects the form and hands it off.
   */
  projectCreateSubmitted(payload: {
    name: string
    /** 父目录：实际目录由主进程按 `<parentDir>/<appId>` 决定。 */
    parentDir: string
    templateId: string
  }): void
  /**
   * 新建项目提交失败（参数校验不过等）时把原因推回列表页。
   *
   * 提交走的是 `ipcMain.on`（单向），主进程抛错渲染层收不到 —— 不推这一条，
   * 用户看到的就是"对话框消失、界面卡住、没有任何请求"。
   */
  projectCreateFailed(message: string): void
  /**
   * Relay the device picked in the device-picker overlay back to the main
   * renderer, whose simulator toolbar owns the device state — the panel only
   * renders the list.
   */
  devicePickerSelected(payload: { deviceName: string }): void

  // ── Embedded overlays ────────────────────────────────────────────────────
  /** Initialise the currently shown compile popover overlay. */
  popoverInit(popoverView: WebContentsView, payload: unknown): void
  /** Initialise the currently shown settings overlay (no-op if hidden). */
  settingsInit(payload: SettingsInitPayload): void
  /** Push the label text (+ anchor) into the tooltip overlay's own renderer. */
  tooltipInit(tooltipView: WebContentsView, payload: unknown): void
  /** Push the template catalog + base-dir defaults into the project-create overlay. */
  projectCreateInit(
    dialogView: WebContentsView,
    payload: { templates: unknown[]; defaultBaseDir: string },
  ): void
  /** Push a discovered update's info into the update overlay. */
  updateAvailable(dialogView: WebContentsView, payload: UpdateInfo): void
  /** Push the currently selected device into the device-picker overlay. */
  devicePickerInit(pickerView: WebContentsView, payload: { deviceName: string }): void
  /** Push the target project into the quick-upload overlay. */
  quickUploadInit(
    dialogView: WebContentsView,
    payload: { dirPath: string; appId: string; name?: string },
  ): void
  /** Push an upload failure into the (still open) quick-upload overlay. */
  quickUploadFailed(message: string): void
  /** Tell the project window an upload finished (it shows the success notice). */
  quickUploadDone(
    target: WebContents,
    payload: { tag: string; steps: string[] },
  ): void

  // ── Standalone windows ───────────────────────────────────────────────────
  /** Initialise the standalone workbench-settings window. */
  workbenchSettingsInit(
    window: BrowserWindow,
    payload: WorkbenchSettingsInitPayload,
  ): void
}

/**
 * Context surface used by the notifier. We only need a small slice of the
 * full WorkbenchContext here; typing it this way avoids an import cycle
 * between the notifier module and workbench-context.
 */
export interface NotifierContext {
  windows: { readonly mainWindow: BrowserWindow }
  views: {
    getSettingsWebContents(): WebContents | null
    /**
     * The detached simulator window's renderer, when that window is open.
     * Optional so narrow test contexts stay valid; the real context always
     * provides it.
     */
    getSimulatorWindowWebContents?(): WebContents | null
    /** 一键上传对话框的渲染进程（失败原因要推回这个还开着的对话框）。 */
    getQuickUploadDialogWebContents?(): WebContents | null
  }
}

/** Safely resolve a WebContents, skipping destroyed / missing targets. */
function liveWebContents(wc: WebContents | undefined | null): WebContents | null {
  if (!wc) return null
  if (wc.isDestroyed()) return null
  return wc
}

/**
 * Build a RendererNotifier bound to the given context. This is the only
 * module allowed to call `webContents.send(...)` in the devtools main process.
 */
export function createRendererNotifier(ctx: NotifierContext): RendererNotifier {
  function sendToMain(channel: string, ...args: unknown[]): void {
    if (ctx.windows.mainWindow.isDestroyed()) return
    const wc = liveWebContents(ctx.windows.mainWindow.webContents)
    if (!wc) return
    wc.send(channel, ...args)
  }

  /**
   * The simulator may be shown in its own window, which renders the SAME
   * `SimulatorPanel` (toolbar + page-path bar) from its own renderer. State
   * pushes that drive those controls must reach both windows or the detached
   * toolbar silently snaps back to stale values (a select whose controlled
   * value never changes looks like "the click does nothing").
   */
  function sendToSimulatorWindow(channel: string, ...args: unknown[]): void {
    const wc = liveWebContents(ctx.views.getSimulatorWindowWebContents?.() ?? null)
    if (!wc) return
    wc.send(channel, ...args)
  }

  return {
    projectStatus(payload) {
      sendToMain(ProjectChannel.Status, payload)
    },
    sessionRuntimeStatus(payload) {
      sendToMain(SessionChannel.RuntimeStatus, payload)
    },
    compileLog(payload) {
      sendToMain(ProjectChannel.CompileLog, payload)
    },
    windowNavigateBack() {
      sendToMain(WindowChannel.NavigateBack)
    },
    windowOpenProject(payload) {
      sendToMain(WindowChannel.OpenProject, payload)
    },
    popoverClosed() {
      sendToMain(PopoverChannel.Closed)
    },
    compileModesChanged(change) {
      sendToMain(ProjectChannel.CompileModesChanged, change)
    },
    compileModesApplyFailed(payload) {
      sendToMain(ProjectChannel.CompileModesApplyFailed, payload)
    },
    hostToolbarHeightChanged(height) {
      sendToMain(ViewChannel.HostToolbarHeightChanged, height)
    },
    hostSidebarWidthChanged(width) {
      sendToMain(ViewChannel.HostSidebarWidthChanged, width)
    },
    hostSidebarCategorySelected(category) {
      sendToMain(ViewChannel.HostSidebarCategorySelected, category)
    },
    simulatorDetachedChanged(detached) {
      sendToMain(SimulatorChannel.DetachedChanged, detached)
      sendToSimulatorWindow(SimulatorChannel.DetachedChanged, detached)
    },
    simulatorToolbarStateChanged(state) {
      sendToMain(SimulatorChannel.ToolbarStateChanged, state)
      sendToSimulatorWindow(SimulatorChannel.ToolbarStateChanged, state)
    },
    editorOpenFile(payload) {
      sendToMain(EditorChannel.OpenFile, payload)
    },
    projectCreateSubmitted(payload) {
      sendToMain(ProjectCreateChannel.Submitted, payload)
    },
    projectCreateFailed(message) {
      sendToMain(ProjectCreateChannel.Failed, message)
    },
    devicePickerSelected(payload) {
      sendToMain(DevicePickerChannel.Selected, payload)
    },

    popoverInit(popoverView, payload) {
      const wc = liveWebContents(popoverView.webContents)
      if (!wc) return
      wc.send(PopoverChannel.Init, payload)
    },
    tooltipInit(tooltipView, payload) {
      const wc = liveWebContents(tooltipView.webContents)
      if (!wc) return
      wc.send(TooltipChannel.Init, payload)
    },
    projectCreateInit(dialogView, payload) {
      const wc = liveWebContents(dialogView.webContents)
      if (!wc) return
      wc.send(ProjectCreateChannel.Init, payload)
    },
    updateAvailable(dialogView, payload) {
      const wc = liveWebContents(dialogView.webContents)
      if (!wc) return
      wc.send(UpdateChannel.Available, payload)
    },
    devicePickerInit(pickerView, payload) {
      const wc = liveWebContents(pickerView.webContents)
      if (!wc) return
      wc.send(DevicePickerChannel.Init, payload)
    },
    quickUploadInit(dialogView, payload) {
      const wc = liveWebContents(dialogView.webContents)
      if (!wc) return
      wc.send(QuickUploadChannel.Init, payload)
    },
    quickUploadFailed(message) {
      const wc = liveWebContents(ctx.views.getQuickUploadDialogWebContents?.() ?? null)
      if (!wc) return
      wc.send(QuickUploadChannel.Failed, message)
    },
    quickUploadDone(target, payload) {
      // 发给**发起上传的项目窗口**，不是主窗口：打开项目后主窗口是隐藏的，
      // 提示发过去用户永远看不到。
      const wc = liveWebContents(target)
      if (!wc) return
      wc.send(QuickUploadChannel.Done, payload)
    },
    settingsInit(payload) {
      const wc = liveWebContents(ctx.views.getSettingsWebContents())
      if (!wc) return
      wc.send(SettingsChannel.Init, payload)
    },

    workbenchSettingsInit(window, payload) {
      if (window.isDestroyed()) return
      const wc = liveWebContents(window.webContents)
      if (!wc) return
      wc.send(WorkbenchSettingsChannel.Init, payload)
    },
  }
}
