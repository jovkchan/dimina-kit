/**
 * Centralised IPC channel name constants for dimina-devtools.
 *
 * Every raw channel string used across main, renderer, preload and e2e code
 * should reference one of these constants so that renaming a channel only
 * requires a single edit.
 */

// ── Simulator (preload → host / renderer ↔ main) ────────────────────────

/**
 * 独立窗口工具栏的状态（设备 / 方向 / 缩放）。
 *
 * `zoom` 用 `number | 'auto'` 而不是 renderer 的 `ZoomSetting`：这个文件是
 * 跨进程共享的，不能依赖 renderer 层的类型。
 */
export interface SimulatorToolbarState {
  deviceName: string
  orientation: 'portrait' | 'landscape'
  zoom: number | 'auto'
}

export const SimulatorChannel = {
  // Ask main to create the simulator as a top-level WebContentsView (so nested
  // render-host <webview>s can attach). Native-host is the sole runtime.
  AttachNative: 'simulator:attach-native',
  // Renderer pushes the selected device's LOGICAL metrics (screen size,
  // pixelRatio, statusBarHeight, …) when the device dropdown changes. Main
  // maps it to a HostEnvSnapshot and live-updates the running service-host
  // window — the authoritative `wx.getSystemInfoSync()` source — so the
  // mini-app sees the selected device without a relaunch.
  SetDeviceInfo: 'simulator:set-device-info',
  // Ask main to soft-reload the LIVE simulator WCV after a watcher rebuild:
  // main forwards a SIMULATOR_EVENTS.RELAUNCH into the shell (which boots a
  // new app session and swaps when ready) instead of destroying the view.
  // Resolves false when there is no live+ready shell — the renderer then falls
  // back to the hard AttachNative rebuild.
  SoftReload: 'simulator:soft-reload',
  Detach: 'simulator:detach',
  Console: 'simulator:console',
  // Main → renderer push of the visible top-of-stack page route whenever the
  // mini-app navigates (navigateTo / switchTab / back). Payload: the page
  // route string (`pagePath` + `?k=v&…` query, same format as
  // `encodePageSpec`/`decodePageSpec`), or '' when unknown. The query lets the
  // page-path bar show params (WeChat DevTools parity) and a recompile restore
  // the current page's params.
  CurrentPage: 'simulator:current-page',
  // 渲染层读当前路由（独立窗口路径栏刚打开时先拿一次，不能只等下一次导航推送）。
  GetCurrentPage: 'simulator:get-current-page',
  // 模拟器弹出到独立窗口 / 收回主窗口。只换父窗口，不重建 WebContents，
  // 所以页面栈 / 表单 / 滚动位置全部保留。
  //   invoke(SetDetached, true)  → 弹出
  //   invoke(SetDetached, false) → 收回
  // 返回 boolean：是否成功（没有活动模拟器时为 false）。
  SetDetached: 'simulator:set-detached',
  // 主进程 → 渲染层推送独立窗口状态（用户点窗口 × 关闭时也要同步按钮）。
  DetachedChanged: 'simulator:detached-changed',
  // 独立窗口工具栏：读当前设备 / 方向 / 缩放（主进程是唯一权威）。
  GetToolbarState: 'simulator:get-toolbar-state',
  // 独立窗口工具栏 → 主进程：改方向 / 缩放。
  SetOrientation: 'simulator:set-orientation',
  SetZoom: 'simulator:set-zoom',
  // 主进程 → 两个窗口的工具栏推送状态变化。
  ToolbarStateChanged: 'simulator:toolbar-state-changed',
  // 主窗口工具栏 → 主进程：同步设备 / 方向 / 缩放。
  SyncToolbarState: 'simulator:sync-toolbar-state',
  // 独立窗口 → 主进程：设备区矩形（独立窗口自己的坐标系）。
  // 独立期间模拟器不参与主窗口的 reconcile，所以它单独走这条通道。
  SetDetachedBounds: 'simulator:set-detached-bounds',
} as const

export type {
  DeviceOrientation,
  NativeDeviceInfo,
  SafeAreaInsets,
} from '@dimina-kit/electron-runtime'

// ── Service host (main → hidden service-host window) ─────────────────────

export const ServiceHostChannel = {
  /**
   * NATIVE-HOST ONLY. Deliver an AppData-panel edit (`{bridgeId, data}`) into
   * the service-host window. The preload resolves the page instance via
   * `getCurrentPages()` and calls `page.setData(data)`, so the resulting `ub`
   * publish flows back through the normal service→render tap — the panel
   * refreshes from the runtime's own state, not an optimistic local echo.
   */
  AppDataSetData: 'service-host:appdata:set-data',
} as const

// ── Custom simulator APIs (downstream-registered, main-process handlers) ──
// invoke: forwards an API call to the registry; result/reject propagates.
//
// This is an ipcMain.handle channel invoked by the **main-window renderer**
// only (trusted host). The simulator guest never reaches it directly — it
// reaches the host via the bridge channels below, so the sender-policy can keep
// the simulator off the IPC white-list.
export const SimulatorCustomApiChannel = {
  Invoke: 'simulator:custom-apis:invoke',
} as const

// ── Custom APIs bridge (simulator → host) ──
// payload = { id, op: 'list' } | { id, op: 'invoke', name, params } for Request,
// { id, result } | { id, error } for Response. Transport (in
// `src/preload/runtime/custom-apis.ts`): native-host — the simulator is a
// top-level WebContentsView (no embedder), so Request goes via
// `ipcRenderer.send` → `ipcMain.on` dispatcher bound to that simWc (view-manager
// `attachNativeCustomApiBridge`) → Response via `simWc.send`. (The old
// renderer-proxied `<webview>` transport, `ipcRenderer.sendToHost` →
// `<webview>.send`, no longer exists — native-host is the sole runtime.)
//
// Request/response are correlated by `id` so multiple concurrent invokes can
// be in flight at once. The standalone runtime owns the wire contract.
export {
  SimulatorCustomApiBridgeChannel,
} from '@dimina-kit/electron-runtime/shared/bridge-channels'

// ── Storage (CDP-backed; main process attaches the debugger to the
// simulator guest and forwards DOMStorage events to the renderer) ──
export const SimulatorStorageChannel = {
  GetSnapshot: 'simulator:storage:snapshot',
  GetActivePrefix: 'simulator:storage:activePrefix',
  Set: 'simulator:storage:set',
  Remove: 'simulator:storage:remove',
  Clear: 'simulator:storage:clear',
  ClearAll: 'simulator:storage:clearAll',
  Event: 'simulator:storage:event',
} as const

// The storage wire-format shapes are owned by the shared inspect package
// (any host's transport carries the same StorageItem/StorageEvent/
// StorageWriteResult); this channel file re-exports them so IPC consumers
// keep a single import point.
export type { StorageEvent, StorageItem, StorageWriteResult } from '@dimina-kit/inspect'

/**
 * A storage mutation reported by the service-host's SYNC wx storage APIs
 * (`setStorageSync`/`removeStorageSync`/`clearStorageSync`). Those run inside the
 * service-host window and write `localStorage` directly, so — unlike the async
 * path (`runtimeInvoke`) and the panel's own writes — they never pass through
 * main and would otherwise leave the Storage panel stale until a manual reload.
 * The service-host posts this over `DiminaServiceBridge` as a `storageChanged`
 * container message; bridge-router hands it to `onServiceStorageChanged`, which
 * pushes the matching `StorageEvent` to the panel. `key` carries the full
 * `${appId}_` prefix (same wire shape as the CDP / async paths).
 */
export type SyncStorageChange =
  | { op: 'set'; key: string; value: string }
  | { op: 'remove'; key: string }
  | { op: 'clear' }

// ── Element inspection (CDP-backed; WXML tree nodes map to real DOM by sid) ──
export const SimulatorElementChannel = {
  Inspect: 'simulator:element:inspect',
  Clear: 'simulator:element:clear',
} as const

// ── WXML tree (native-host: main pulls the tree from the active render-host
// <webview> guest via render-inspect, and pushes/answers here — mirroring the
// Storage panel's main→renderer contract so the renderer panel is unchanged) ──
export const SimulatorWxmlChannel = {
  GetSnapshot: 'simulator:wxml:snapshot',
  Event: 'simulator:wxml:event',
  // renderer→main: whether the WXML panel is currently visible/active. Main
  // only installs the render-guest DOM MutationObserver + pushes live tree
  // updates while active, so an unseen panel never drives a full Vue-tree walk.
  SetActive: 'simulator:wxml:setActive',
} as const

// ── AppData (native-host: main taps the service→render setData stream in
// bridge-router and pushes the cumulative snapshot here — the service logic runs
// in the hidden service-host window, not a Worker in the simulator guest) ──
export const SimulatorAppDataChannel = {
  GetSnapshot: 'simulator:appdata:snapshot',
  Event: 'simulator:appdata:event',
  // renderer → main invoke: write an AppData-panel edit back into the running
  // page (forwarded to the service host via ServiceHostChannel.AppDataSetData).
  SetData: 'simulator:appdata:set-data',
} as const

// The element-inspection payload shape is owned by the shared inspect
// package (it is produced inside render-layer documents by any host); this
// channel file re-exports it so IPC consumers keep a single import point.
export type { ElementInspection } from '@dimina-kit/inspect'

// ── Workbench settings ───────────────────────────────────────────────────

export const WorkbenchSettingsChannel = {
  Get: 'workbenchSettings:get',
  Save: 'workbenchSettings:save',
  SetTheme: 'workbenchSettings:setTheme',
  Restart: 'workbenchSettings:restart',
  GetCdpStatus: 'workbenchSettings:getCdpStatus',
  GetMcpStatus: 'workbenchSettings:getMcpStatus',
  Init: 'workbenchSettings:init',
  /** Current app version + whether an update checker is wired up. */
  GetAppInfo: 'workbenchSettings:getAppInfo',
  /** Check for an update now; downloads and installs silently when found. */
  CheckForUpdates: 'workbenchSettings:checkForUpdates',
  // Main → renderer push: the active color scheme flipped (OS change or in-app
  // SetTheme). Payload is `isDark: boolean`. The app's CSS reacts to
  // `prefers-color-scheme` automatically; this exists for the few JS consumers
  // (Monaco's theme) that can't observe that media change — Electron does NOT
  // dispatch the renderer's `matchMedia('(prefers-color-scheme)')` change event
  // for programmatic `nativeTheme.themeSource` assignments.
  ThemeChanged: 'workbenchSettings:themeChanged',
} as const

// ── Project session ──────────────────────────────────────────────────────

export const ProjectChannel = {
  Open: 'project:open',
  Close: 'project:close',
  // Renderer → main invoke: run one real recompile of the active session
  // (the popover 重新编译 button). Resolves `{ supported: boolean }`; rejects
  // on build failure or when no session is active.
  Rebuild: 'project:rebuild',
  GetPages: 'project:getPages',
  GetCompileConfig: 'project:getCompileConfig',
  SaveCompileConfig: 'project:saveCompileConfig',
  // Renderer → main invoke: the id-based in-memory snapshot for the
  // currently open project's `CompileModeStore`. There is no
  // `SaveCompileModes` counterpart any more — the store is main's alone to
  // mutate, via `PopoverChannel.Apply`'s command.
  GetCompileModeState: 'project:getCompileModeState',
  // Main → renderer push: the open project's `CompileModeStore` advanced —
  // via the popover, or any other command source. Carries the full
  // `CompileModeChange` (revision, state, relaunch).
  CompileModesChanged: 'project:compileModesChanged',
  // Main → renderer push: an `applyCompileModeCommand` rejected (e.g. a
  // failed persist). Carries `{ message }`; the renderer surfaces it as a
  // compile-status error without touching `compileModes`.
  CompileModesApplyFailed: 'project:compileModesApplyFailed',
  Status: 'project:status',
  // Main → renderer push of per-line dmcc compile logs (devkit `onLog`).
  // Dedicated channel: `project:status` keeps its one-event-per-payload
  // contract (compileEvents), this one carries the line stream (compileLogs).
  CompileLog: 'project:compileLog',
  CaptureThumbnail: 'project:captureThumbnail',
  GetThumbnail: 'project:getThumbnail',
} as const

// ── Session runtime status ───────────────────────────────────────────────
//
// Main → renderer push of the post-compile SESSION lifecycle (spawn → running
// → crash/timeout), distinct from `ProjectChannel.Status` which only tracks
// compile outcomes. Compile succeeding tells the renderer nothing about
// whether the simulator actually booted — this channel closes that gap.

export const SessionChannel = {
  RuntimeStatus: 'session:runtimeStatus',
} as const

// ── Project file system (sandboxed to active project root) ────────────────
//
// Read/write access to the active project's files, used by the in-renderer
// Monaco editor. Every path is verified against the active project root in
// the main process (see `services/project-fs`). Replaces the OpenSumi
// editor's `editor:fs:*` bridge — same sandbox, callable from the main
// renderer instead of a separate WebContentsView.

export const ProjectFsChannel = {
  GetRoot: 'project:fs:getRoot',
  ReadFile: 'project:fs:readFile',
  WriteFile: 'project:fs:writeFile',
  /**
   * Synchronous (blocking) write, used ONLY by the editor's `beforeunload`
   * flush: a hard window/app close tears the renderer down before an async
   * `WriteFile` IPC can round-trip, so the last in-debounce-window edit would
   * be lost. `sendSync` blocks page teardown until the bytes hit disk. Runs the
   * SAME sandbox as `WriteFile` (see project-fs `writeFileSync`).
   */
  WriteFileSync: 'project:fs:writeFileSync',
  ListFiles: 'project:fs:listFiles',
} as const

// ── Editor (main → renderer) ──────────────────────────────────────────────
//
// Drives the in-renderer Monaco editor from the main process. Used by the
// "click a console file link → open the file at line:col" pipeline: the
// embedded DevTools front-end routes a source-link click through an open-
// resource handler → Electron `devtools-open-url` on the service host → main
// maps the resource URL to a project-relative path → this event opens it in
// Monaco. Payload: `EditorOpenFilePayload`.

export const EditorChannel = {
  /** main → renderer: open `path` (project-relative POSIX) at `line`/`column`. */
  OpenFile: 'editor:openFile',
} as const

/** Payload for `editor:openFile`. `line`/`column` are 1-based for Monaco. */
export interface EditorOpenFilePayload {
  /** Project-relative POSIX path (the same key Monaco opens files by). */
  path: string
  /** 1-based line to reveal; omitted/<=0 means open without moving the cursor. */
  line?: number
  /** 1-based column to reveal; defaults to 1 when a line is given. */
  column?: number
}

// ── Project list / workspace ─────────────────────────────────────────────

export const ProjectsChannel = {
  List: 'projects:list',
  Add: 'projects:add',
  Remove: 'projects:remove',
  /** Edit an existing record's name / icon; its path stays the identity. */
  Update: 'projects:update',
  /** Merged + sanitized template catalog for the create-project dialog. */
  ListTemplates: 'projects:listTemplates',
  /** Host-supplied create-project dialog hook (returns input or null). */
  OpenCreateDialog: 'projects:openCreateDialog',
  /** Host-supplied edit-project dialog hook; `null` means no hook is configured. */
  OpenEditDialog: 'projects:openEditDialog',
  /** Server-side scaffold + register (delegates to create-project-service). */
  Create: 'projects:create',
  /**
   * 我负责的服务端应用（mps `/v1/dev/app/list`），用于项目列表"服务端有、本地
   * 没拉取"的对账；未登录或服务端不可达时返回空数组。
   */
  ListRemote: 'projects:listRemote',
  /**
   * 把服务端应用绑定到本地源码目录（写 `project.config.json` 的 appid 并登记）。
   * 入参 `{ appId, dirPath }`，返回 Project —— 绑定后就是普通项目。
   */
  BindRemote: 'projects:bindRemote',
  /** Default values used to pre-fill the create-project dialog (baseDir). */
  GetCreateDefaults: 'projects:getCreateDefaults',
} as const

/** Renderer-facing payload for `projects:getCreateDefaults`. */
export interface ProjectCreateDefaults {
  /** Absolute directory used as the parent for new projects. */
  baseDir: string
}

// ── Git（版本控制面板） ───────────────────────────────────────────────────
//
// 全部以「仓库目录」为第一个参数（渲染层传当前项目路径）。写操作只在主进程
// 执行 git，渲染层永远不接触命令行。

export const GitChannel = {
  /** 工作区状态（porcelain v2）+ 分支/ahead-behind。 */
  Status: 'git:status',
  /** 单文件 unidiff；第三个参数 staged 决定读暂存区还是工作区。 */
  Diff: 'git:diff',
  /** 暂存单个文件，省略路径时暂存全部。 */
  Stage: 'git:stage',
  /** 取消暂存单个文件，省略路径时全部取消。 */
  Unstage: 'git:unstage',
  Commit: 'git:commit',
  Branches: 'git:branches',
  Submodules: 'git:submodules',
  /** 最近提交（默认 30 条）。 */
  Log: 'git:log',
  /**
   * 把 git 版本打成 ZIP 并保存到本地（`git archive`，取的是提交内容而不是工作区）。
   * 入参 `{ dirPath, ref? }`，ref 缺省为 HEAD；用户取消保存返回 null。
   */
  Archive: 'git:archive',
  /**
   * 上传（= 推送）：把当前源码同步进独立发布副本 → commit → 打 tag → push →
   * 触发服务端编译。入参 `{ dirPath, appId, tagName, changelog? }`。
   */
  Upload: 'git:upload',
  /** 抓取/拉取/推送/合并/切分支：入参 `{ dirPath, op, branch? }`。 */
  Op: 'git:op',
  /** 贮藏列表。 */
  StashList: 'git:stashList',
  /** 贮藏当前改动：`{ dirPath, message?, includeUntracked? }`。 */
  StashSave: 'git:stashSave',
  /** 应用/弹出/删除贮藏：`{ dirPath, index, action }`。 */
  StashAction: 'git:stashAction',
  /** 创建分支：`{ dirPath, name, from? }`。 */
  CreateBranch: 'git:createBranch',
  /** 删除分支：`{ dirPath, name }`。 */
  DeleteBranch: 'git:deleteBranch',
  /** 合并：`{ dirPath, branch, noFf? }`。 */
  Merge: 'git:merge',
  /** 标签列表。 */
  Tags: 'git:tags',
  /** 远程列表（只读展示）。 */
  Remotes: 'git:remotes',
  /** 提交详情：`{ dirPath, hash }`。 */
  CommitDetail: 'git:commitDetail',
  /** 某次提交里单文件的 diff：`{ dirPath, hash, filePath }`。 */
  CommitFileDiff: 'git:commitFileDiff',
  /** 读取 git 设置（user.name/email + .gitignore）。 */
  GetConfig: 'git:getConfig',
  /** 保存 git 设置。 */
  SaveConfig: 'git:saveConfig',
  /** Git 命令日志（增量拉取）：入参 `sinceId`，返回 id 更大的记录。 */
  CommandLog: 'git:commandLog',
  /** 清空 Git 命令日志。 */
  ClearCommandLog: 'git:clearCommandLog',
  /**
   * 初始化仓库：`{ dirPath, appId? }`。有 appId 且配置了 GitLab 基址/group 时
   * 顺带挂上 origin（新建项目的本地目录通常还没有 `.git`）。
   */
  Init: 'git:init',
  /**
   * 顶部浮层的开关：`true` = 打开（覆盖工具栏那一行、向下展开），`false` = 关闭。
   * 打开时入参为 `{ dirPath, appId?, name? }`，由主进程把目标下发给浮层页面。
   */
  SetPanelVisible: 'git:setPanelVisible',
} as const

// ── Dialog ───────────────────────────────────────────────────────────────

export const DialogChannel = {
  OpenDirectory: 'dialog:openDirectory',
} as const
// ── Window ───────────────────────────────────────────────────────────────

export const WindowChannel = {
  NavigateBack: 'window:navigateBack',
  OpenProject: 'window:openProject',
  // Renderer → main invoke: open `project` in its own standalone workbench
  // window (`entries/workbench/`), replacing the old in-place `page: 'project'`
  // switch inside the list window's React tree.
  OpenProjectWindow: 'window:openProjectWindow',
} as const

// ── App ──────────────────────────────────────────────────────────────────

export const AppChannel = {
  GetBranding: 'app:getBranding',
} as const

// ── Auth (jcgo 登录) ─────────────────────────────────────────────────────
//
// 登录态由主进程单例持有（见 services/auth），两个窗口读同一份。
//   Login:  渲染层提交账号密码，主进程调 jcgo /login + /getInfo
//   Logout: 作废服务端会话并清本地缓存
//   GetSession: 读当前会话（未登录返回 null）
//   SessionChanged: 主进程 → 所有窗口推送登录态变化
export const AuthChannel = {
  Login: 'auth:login',
  Logout: 'auth:logout',
  GetSession: 'auth:getSession',
  /** 上次登录的账号，用于回填登录框。 */
  GetLastUsername: 'auth:getLastUsername',
  /**
   * 服务端环境（本地 / UAT / 正式）。登录窗口在**登录前**就要能选和维护，
   * 所以这几个通道在登录门阶段单独注册，不依赖任何窗口 context。
   */
  GetServers: 'auth:getServers',
  SaveServers: 'auth:saveServers',
  /**
   * 探测一个环境是否可用：分别打主服务与 mps 的探活地址，返回各自结果。
   *
   * 为什么需要：主服务填 8085、mps 实际在 8092 时，`mpsBaseUrl` 留空会静默回落到
   * `{主服务}/mps` → 404，用户登录正常、头像正常，却一个线上应用都看不到。
   * 让配置阶段就能测出来，比事后看列表为空好排查得多。
   */
  TestServers: 'auth:testServers',
  /** 打开「服务端环境维护」小窗口（登录页的「维护」按钮）。 */
  OpenServersWindow: 'auth:openServersWindow',
  /** 环境列表/选中项已变化（维护窗口保存后推给登录页等）。 */
  ServersChanged: 'auth:serversChanged',
  SessionChanged: 'auth:sessionChanged',
} as const

// ── miniappSnapshot (unified panel snapshot framework) ───────────────────
//
// Two generic channels shared by every snapshot source (AppData, WXML, …).
// Adding a new panel needs no new channel.
//   Push: preload → renderer (`sendToHost`), payload: SnapshotEnvelope
//   Pull: renderer → preload (`webview.send`),  payload: { id }

export const MiniappSnapshotChannel = {
  Push: 'miniapp-snapshot:push',
  Pull: 'miniapp-snapshot:pull',
} as const

// ── Automation (WebSocket server) ────────────────────────────────────────

export const AutomationChannel = {
  GetPort: 'automation:port',
} as const

// ── Standalone internal (app-wide) DevTools debug window ─────────────────

export const InternalDevtoolsChannel = {
  // Open (or focus, if already open) the internal debug DevTools, hosted in
  // its own dedicated window (see internal-devtools-window/index.ts).
  Open: 'internal-devtools:open',
} as const
