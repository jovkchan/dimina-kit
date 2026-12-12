import type { CompileModeChange, CompileModeState, Project, ProjectType } from '@/shared/types'
import type { ZoomSetting } from '@/shared/constants'
import type { NativeDeviceInfo } from '../../../shared/ipc-channels'
import {
  ProjectChannel,
  SimulatorChannel,
  WindowChannel,
} from '../../../shared/ipc-channels'
import {
  PopoverChannel,
  OverlayChannel,
  TooltipChannel,
  ProjectCreateChannel,
  DevicePickerChannel,
  QuickUploadChannel,
  ViewChannel,
} from '../../../shared/ipc-channels-overlays'
import type { PlacementSnapshot } from '@dimina-kit/electron-deck/layout'
import { invoke, invokeStrict, on, send } from './ipc-transport'
import type { ProjectTemplateInfo } from './project-api'

export interface PopoverInitPayload {
  top: number
  left: number
  /** The project's compile modes, id-based, and which one is selected. */
  state: CompileModeState
  /** Every page path in the project, for the 启动页面 picker. */
  pages: string[]
  /**
   * What 普通编译 launches — shown as its subtitle so the fixed entry is not
   * an unexplained label, and used as the default start page for a new mode.
   */
  entryPagePath: string
  /**
   * The simulator's currently visible route (`pagePath?query`), or `''` when
   * nothing is running. Backs 以当前页面新建编译模式.
   */
  currentRoute: string
}

/**
 * What the main renderer SENDS to show/re-show the popover — `state` is
 * omitted: main injects the live `CompileModeState` from the open project's
 * store itself, ignoring anything a stale or misbehaving sender provides.
 */
export type PopoverShowPayload = Omit<PopoverInitPayload, 'state'>

/**
 * Ask main to create the simulator as a top-level WebContentsView loading
 * `simulatorUrl` (so DeviceShell's nested render-host `<webview>`s can attach —
 * impossible inside a renderer `<webview>` guest). native-host is the sole
 * runtime, so this is the only simulator-mount entry point.
 */
export function attachNativeSimulator(simulatorUrl: string, simWidth: number): Promise<void> {
  return invoke<void>(SimulatorChannel.AttachNative, simulatorUrl, simWidth)
}

/**
 * Soft-reload the live native simulator after a watcher rebuild: main forwards
 * a RELAUNCH into the existing DeviceShell WCV (which boots a new app session
 * and swaps when it is ready) instead of destroying the view. Resolves `true`
 * when main accepted; `false`/`undefined` (no live+ready shell, or the lenient
 * invoke swallowed a failure) means the caller must fall back to the hard
 * {@link attachNativeSimulator} rebuild.
 */
export function softReloadNativeSimulator(simulatorUrl: string): Promise<boolean | undefined> {
  return invoke<boolean | undefined>(SimulatorChannel.SoftReload, simulatorUrl)
}

/** Detach the Chromium DevTools view. */
export function detachSimulator(): Promise<void> {
  return invoke<void>(SimulatorChannel.Detach)
}

/**
 * 模拟器弹出到独立窗口 / 收回主窗口。
 *
 * 只换父窗口，不重建 WebContents —— 页面栈、表单、滚动位置全部保留。
 * 返回 false 表示当前没有可搬的模拟器视图。
 */
export function setSimulatorDetached(detached: boolean): Promise<boolean> {
  return invoke<boolean>(SimulatorChannel.SetDetached, detached)
}

/** 订阅独立窗口状态变化（用户点窗口 × 关闭时也会推送）。 */
export function onSimulatorDetachedChanged(
  listener: (detached: boolean) => void,
): () => void {
  return on(SimulatorChannel.DetachedChanged, (detached) => {
    listener(detached === true)
  })
}

/** 独立窗口工具栏的状态（设备 / 方向 / 缩放）。 */
export interface SimulatorToolbarState {
  deviceName: string
  orientation: 'portrait' | 'landscape'
  zoom: ZoomSetting
}

/** 读独立窗口工具栏状态。 */
export function getSimulatorToolbarState(): Promise<SimulatorToolbarState> {
  return invoke<SimulatorToolbarState>(SimulatorChannel.GetToolbarState)
}

/**
 * 读当前可见页路由。独立窗口的路径栏在挂载时先读一次 —— 它没有启动 URL 可以
 * 播种，只靠后续推送会让路径栏空着，直到用户操作触发下一次导航。
 */
export function getSimulatorCurrentPage(): Promise<string> {
  return invoke<string>(SimulatorChannel.GetCurrentPage)
}

/** 订阅工具栏状态变化（两个窗口共用一份，主进程推送）。 */
export function onSimulatorToolbarState(
  listener: (state: SimulatorToolbarState) => void,
): () => void {
  return on(SimulatorChannel.ToolbarStateChanged, (state) => {
    listener(state as SimulatorToolbarState)
  })
}

/** 改方向（独立窗口工具栏用；主窗口走 use-device）。 */
export function setSimulatorOrientation(
  orientation: 'portrait' | 'landscape',
): Promise<void> {
  return invoke<void>(SimulatorChannel.SetOrientation, orientation)
}

/** 改缩放（独立窗口工具栏用）。 */
export function setSimulatorZoom(zoom: ZoomSetting): Promise<void> {
  return invoke<void>(SimulatorChannel.SetZoom, zoom)
}

/** 主窗口工具栏把设备 / 方向同步给主进程（独立窗口工具栏读同一份）。 */
export function syncSimulatorToolbarState(
  patch: Partial<Pick<SimulatorToolbarState, 'deviceName' | 'orientation' | 'zoom'>>,
): Promise<void> {
  return invoke<void>(SimulatorChannel.SyncToolbarState, patch)
}

/**
 * 独立窗口 → 主进程：设备区矩形（独立窗口自己的坐标系）。
 *
 * 独立期间模拟器不参与主窗口的 placement reconcile（否则主窗口坐标会覆盖
 * 独立窗口的布局），所以它单独走这条通道。
 */
export function setSimulatorDetachedBounds(bounds: {
  x: number
  y: number
  width: number
  height: number
  /**
   * The detached window's resolved zoom percent (the toolbar's own selection,
   * or the auto-fit value it derives from this window's device region). Main
   * applies it to the simulator WCV — the main-window reconcile path that
   * normally carries zoom is skipped while detached.
   */
  zoom?: number
}): Promise<void> {
  return invoke<void>(SimulatorChannel.SetDetachedBounds, bounds)
}

/**
 * NATIVE-HOST ONLY. Push the selected device's logical metrics so main can
 * live-update the running service-host window's host-env snapshot — the
 * authoritative `wx.getSystemInfoSync()` source — without a relaunch.
 */
export function setNativeDeviceInfo(device: NativeDeviceInfo): Promise<void> {
  return invoke<void>(SimulatorChannel.SetDeviceInfo, device)
}

/** Show the compile-popover overlay anchored below `top`/`left`. */
export function showPopover(payload: PopoverShowPayload): Promise<void> {
  return invoke<void>(PopoverChannel.Show, payload)
}

/** Hide the compile-popover overlay. */
export function hidePopover(): Promise<void> {
  return invoke<void>(PopoverChannel.Hide)
}

export interface TooltipShowPayload {
  anchor: { x: number; y: number; width: number; height: number }
  text: string
}

export interface TooltipRenderPayload {
  requestId: number
  text: string
  maxWidth: number
}

/** Warm the hidden tooltip renderer for the project toolbar. */
export function prepareTooltip(): void {
  send(TooltipChannel.Prepare)
}

/**
 * Show (or reposition + retext, if already shown) the tooltip overlay
 * anchored to `anchor`. Fire-and-forget (`send`, not `invoke`) — a tooltip
 * needs to feel instant on hover, and nothing here needs a reply. See
 * `TooltipChannel`'s doc-comment (shared/ipc-channels.ts) for why this is a
 * WebContentsView overlay rather than the `ui/tooltip` Radix component or the
 * native `title` attribute.
 */
export function showTooltip(payload: TooltipShowPayload): void {
  send(TooltipChannel.Show, payload)
}

/** Hide the tooltip overlay. */
export function hideTooltip(): void {
  send(TooltipChannel.Hide)
}

/** Announce that an overlay renderer has installed all inbound listeners. */
export function notifyOverlayReady(): void {
  send(OverlayChannel.Ready)
}

/** Subscribe to the latest render request for the tooltip overlay. */
export function onTooltipInit(handler: (payload: TooltipRenderPayload) => void): () => void {
  return on<[TooltipRenderPayload]>(TooltipChannel.Init, (payload) => handler(payload))
}

/** Report the tooltip's intrinsic painted footprint for the current request. */
export function reportTooltipMeasured(payload: {
  requestId: number
  width: number
  height: number
}): void {
  send(TooltipChannel.Measured, payload)
}

export interface ProjectCreateShowPayload {
  templates: ProjectTemplateInfo[]
  defaultBaseDir: string
}

export interface ProjectCreateSubmitPayload {
  name: string
  /** 父目录：实际目录由主进程按 `<parentDir>/<appId>` 决定。 */
  parentDir: string
  templateId: string
}

/**
 * Ask main to show the project-create overlay panel (VIEW_LAYER.dialog), fed
 * the already-resolved template catalog + suggested base dir. Replaces the
 * old `fixed inset-0` Radix portal, which paints inside the main window's own
 * renderer and is occluded by any native WebContentsView mounted on top.
 */
export function showProjectCreateDialog(payload: ProjectCreateShowPayload): void {
  send(ProjectCreateChannel.Show, payload)
}

/** Hide the project-create overlay panel without submitting. */
export function cancelProjectCreate(): void {
  send(ProjectCreateChannel.Cancel)
}

/** Submit the collected create-project form from the overlay panel. */
export function submitProjectCreate(input: ProjectCreateSubmitPayload): void {
  send(ProjectCreateChannel.Submit, input)
}

/** Subscribe to the render request pushed into the project-create overlay panel. */
export function onProjectCreateInit(
  handler: (payload: ProjectCreateShowPayload) => void,
): () => void {
  return on<[ProjectCreateShowPayload]>(ProjectCreateChannel.Init, (payload) => handler(payload))
}

/** Subscribe to the relayed create-project submission (received by main.tsx, not the panel itself). */
export function onProjectCreateSubmitted(
  handler: (input: ProjectCreateSubmitPayload) => void,
): () => void {
  return on<[ProjectCreateSubmitPayload]>(ProjectCreateChannel.Submitted, (input) => handler(input))
}

/**
 * 订阅新建项目提交失败的原因。
 *
 * 提交是单向 `send`，主进程校验失败时渲染层收不到任何回应 —— 不订阅这一条，
 * 用户看到的就是"对话框消失、界面卡住、没有任何请求"。
 */
export function onProjectCreateFailed(handler: (message: string) => void): () => void {
  return on<[string]>(ProjectCreateChannel.Failed, (message) => handler(message))
}

/** The device-picker overlay's whole state: which device is currently selected. */
export interface DevicePickerDevicePayload {
  deviceName: string
}

/**
 * Ask main to show the device-picker overlay panel (VIEW_LAYER.dialog), seeded
 * with the currently selected device. The simulator's own WebContentsView sits
 * on top of the toolbar's renderer and overlaps a centred dialog, so this panel
 * cannot live in the toolbar's DOM.
 */
export function showDevicePicker(payload: DevicePickerDevicePayload): void {
  send(DevicePickerChannel.Show, payload)
}

/** Hide the device-picker overlay panel without changing the device. */
export function cancelDevicePicker(): void {
  send(DevicePickerChannel.Cancel)
}

/** Commit the device picked in the overlay panel; main hides it and relays the choice. */
export function selectDevice(payload: DevicePickerDevicePayload): void {
  send(DevicePickerChannel.Select, payload)
}

/** Subscribe to the selected device pushed into the device-picker overlay panel. */
export function onDevicePickerInit(
  handler: (payload: DevicePickerDevicePayload) => void,
): () => void {
  return on<[DevicePickerDevicePayload]>(DevicePickerChannel.Init, (payload) => handler(payload))
}

/** Subscribe to the relayed device choice (received by the toolbar, not the panel itself). */
export function onDevicePickerSelected(
  handler: (payload: DevicePickerDevicePayload) => void,
): () => void {
  return on<[DevicePickerDevicePayload]>(DevicePickerChannel.Selected, (payload) => handler(payload))
}

// ── 一键上传对话框 ─────────────────────────────────────────────────────────

/** 打开对话框的目标项目。 */
export interface QuickUploadTargetPayload {
  dirPath: string
  appId: string
  name?: string
}

/** 对话框收集的表单。 */
export interface QuickUploadFormPayload {
  /** 提交说明：可空 —— 改动可能早就提交过了，这时只剩发布。 */
  message: string
  /** 版本号（git tag）：发布必填。 */
  tag: string
  versionName?: string
  changelog?: string
}

/**
 * 打开一键上传对话框（原生 overlay 面板）。工作台里的 DOM 弹窗会被模拟器/
 * 编辑器的 WCV 盖住，所以这个对话框必须走 overlay。
 */
export function showQuickUploadDialog(payload: QuickUploadTargetPayload): void {
  send(QuickUploadChannel.Show, payload)
}

/** 关闭对话框（不执行上传）。 */
export function cancelQuickUpload(): void {
  send(QuickUploadChannel.Cancel)
}

/** 确认上传：主进程执行暂存 → 提交 → 推送 → 发布。 */
export function submitQuickUpload(form: QuickUploadFormPayload): void {
  send(QuickUploadChannel.Submit, form)
}

/** 订阅主进程推入对话框的目标项目。 */
export function onQuickUploadInit(
  handler: (payload: QuickUploadTargetPayload) => void,
): () => void {
  return on<[QuickUploadTargetPayload]>(QuickUploadChannel.Init, (payload) => handler(payload))
}

/** 订阅上传失败原因（对话框保持打开，用户可改后重试）。 */
export function onQuickUploadFailed(handler: (message: string) => void): () => void {
  return on<[string]>(QuickUploadChannel.Failed, (message) => handler(message))
}

/** 订阅上传完成（项目窗口据此显示成功提示）。 */
export function onQuickUploadDone(
  handler: (payload: { tag: string; steps: string[] }) => void,
): () => void {
  return on<[{ tag: string; steps: string[] }]>(QuickUploadChannel.Done, (payload) =>
    handler(payload),
  )
}

// ── Event subscriptions ─────────────────────────────────────────────────────

/** Listen for popover-closed broadcasts emitted by the main process. */
export function onPopoverClosed(handler: () => void): () => void {
  return on<[]>(PopoverChannel.Closed, () => handler())
}

/**
 * Subscribe to the `popover:init` event received by the popover window itself
 * after the main process positions it and feeds it the current compile config.
 */
export function onPopoverInit(
  handler: (payload: PopoverInitPayload) => void,
): () => void {
  return on<[PopoverInitPayload]>(PopoverChannel.Init, (payload) => handler(payload))
}

/** Subscribe to the open project's `CompileModeStore` advancing — via the popover or any other command source. */
export function onCompileModesChanged(
  handler: (change: CompileModeChange) => void,
): () => void {
  return on<[CompileModeChange]>(ProjectChannel.CompileModesChanged, (change) => handler(change))
}

/** Subscribe to a rejected compile-mode command (e.g. a failed persist) so the caller can surface it without touching its mirrored state. */
export function onCompileModesApplyFailed(
  handler: (payload: { message: string }) => void,
): () => void {
  return on<[{ message: string }]>(
    ProjectChannel.CompileModesApplyFailed,
    (payload) => handler(payload),
  )
}

/** Listen for the back-to-project-list navigation event from the app menu. */
export function onWindowNavigateBack(handler: () => void): () => void {
  return on<[]>(WindowChannel.NavigateBack, () => handler())
}

/**
 * Listen for the open-project push from the main process (MCP `project_open`).
 * The renderer owns the open path — mounting ProjectRuntime is what compiles
 * the project and attaches the simulator — so main asks instead of opening
 * the workspace session itself.
 */
export function onWindowOpenProject(
  handler: (project: { name: string; path: string }) => void,
): () => void {
  return on<[{ name: string; path: string }]>(
    WindowChannel.OpenProject,
    (project) => handler(project),
  )
}

/**
 * Ask main to open `project` in its own standalone workbench window
 * (`entries/workbench/`), replacing the old in-place `page: 'project'` switch
 * inside the list window. Fire-and-forget from the caller's perspective — the
 * new window reports its own screen state once it boots.
 */
export function openProjectWindow(project: Project): Promise<void> {
  return invoke<void>(WindowChannel.OpenProjectWindow, project)
}

/**
 * NATIVE-HOST ONLY. Subscribe to the visible page route pushed by main on every
 * in-app navigation (the page stack lives in the DeviceShell WebContentsView,
 * so the renderer can't observe it from `<webview>` nav events). The default
 * path derives the current page from the simulator `<webview>` itself and never
 * receives this.
 */
export function onSimulatorCurrentPage(handler: (pagePath: string) => void): () => void {
  return on<[string]>(SimulatorChannel.CurrentPage, (pagePath) => handler(pagePath))
}

/**
 * Publish the window-level placement snapshot: the full desired-placement table
 * for every managed native view in this commit tick (one monotonic epoch,
 * `generation` per renderer lifetime). The renderer's central placement
 * publisher coalesces per-frame; main reconciles this against its actual view
 * tree. Single source of truth superseding the per-view bounds publishers.
 */
export function publishPlacementSnapshot(
  snapshot: PlacementSnapshot<{ zoom?: number }>,
): Promise<void> {
  return invoke<void>(ViewChannel.PlacementSnapshot, snapshot)
}

/**
 * Subscribe to the reserved host-toolbar height pushed by the main process after
 * the toolbar WCV's own renderer advertises its intrinsic content height. The
 * main-window renderer sets its placeholder div's CSS height to this, which
 * re-measures the forward anchor and closes the dynamic-height loop.
 */
export function onHostToolbarHeightChanged(handler: (height: number) => void): () => void {
  return on<[number]>(ViewChannel.HostToolbarHeightChanged, (height) => handler(height))
}

/**
 * Pull the last host-toolbar height main notified (retained main-side). Replay
 * companion to {@link onHostToolbarHeightChanged}: the push subscription mounts
 * with the project view, and the toolbar's size-advertiser deduplicates (a
 * height already reported is never re-sent), so a height pushed while no
 * project view was mounted is never re-pushed — a freshly-mounted placeholder
 * must pull it (cold start on the project list; always close-project →
 * reopen). Resolves `undefined` when the lenient invoke swallowed a main-side
 * failure; callers keep their current height in that case.
 */
export function getHostToolbarHeight(): Promise<number | undefined> {
  return invoke<number | undefined>(ViewChannel.HostToolbarGetHeight)
}

/**
 * Subscribe to the reserved host-sidebar width pushed by the main process after
 * the sidebar WCV's own renderer advertises its intrinsic content width. Mirrors
 * {@link onHostToolbarHeightChanged} on the inline axis.
 */
export function onHostSidebarWidthChanged(handler: (width: number) => void): () => void {
  return on<[number]>(ViewChannel.HostSidebarWidthChanged, (width) => handler(width))
}

/**
 * Pull the last host-sidebar width main notified (retained main-side). Replay
 * companion to {@link onHostSidebarWidthChanged} — mirrors {@link getHostToolbarHeight}
 * on the inline axis; see that function's doc-comment for the mount-time-replay
 * race it guards against.
 */
export function getHostSidebarWidth(): Promise<number | undefined> {
  return invoke<number | undefined>(ViewChannel.HostSidebarGetWidth)
}

/**
 * Subscribe to the project category selected in the host-sidebar's content —
 * devtools' own default icon rail, or any downstream replacement sending on
 * the same channel. Push-only; see `ViewChannel.HostSidebarCategorySelected`
 * for why no pull/replay companion is needed.
 */
export function onHostSidebarCategorySelected(handler: (category: ProjectType) => void): () => void {
  return on<[ProjectType]>(ViewChannel.HostSidebarCategorySelected, (category) => handler(category))
}

/**
 * Allocate this renderer session's placement-generation seed from main. See
 * `renderer-placement-generation.ts` for why the seed is main-assigned
 * rather than derived from `Date.now()`. Uses the STRICT invoke variant,
 * unlike most facades here: the lenient `invoke`'s undefined-on-failure
 * would let a fresh renderer session silently keep counting from a
 * local-only 0 while main's high-water mark from a previous session is
 * still far ahead — reproducing the exact class of bug this seed replaced
 * `Date.now()` to fix, just triggered by an IPC failure instead of a clock
 * one. Rejects on failure; the caller (`ensurePlacementGenerationSeeded`)
 * retries rather than falling back to a local sequence.
 */
export function allocatePlacementGeneration(): Promise<number> {
  return invokeStrict<number>(ViewChannel.AllocatePlacementGeneration)
}
