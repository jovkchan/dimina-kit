import type { IpcMainEvent, WebContents } from 'electron'
import { BrowserWindow, ipcMain, nativeTheme, shell, WebContentsView, webContents } from 'electron'
import { cjsSiblingPreloadPath } from '../../utils/paths.js'
import { simDeskBg } from '../../utils/theme.js'
import { createSimulatorWindow, SIMULATOR_TOOLBAR_H } from '../../windows/simulator-window/index.js'
import { handleWindowOpenExternal } from '../../windows/navigation-hardening.js'
import { SimulatorCustomApiBridgeChannel } from '../../../shared/ipc-channels.js'
import * as layout from '../layout/index.js'
import {
  handleCustomApiBridgeRequest,
  type CustomApiBridgeRequest,
} from '../simulator/custom-apis.js'
import type { GuestPageInsetPolicy, SafeAreaController } from '../safe-area/index.js'
import { parseGuestPageInsetPolicy } from '../safe-area/index.js'
import { configureMiniappSession, miniappPartition } from './miniapp-partition.js'
import { refreshGuestStylesheets } from './refresh-styles.js'
import { parseRoute } from '../../../shared/simulator-route.js'
import { SIMULATOR_EVENTS } from '../../../shared/bridge-channels.js'
import type { RelaunchPayload } from '../../../shared/bridge-channels.js'
import { VIEW_ID } from '../../../shared/view-ids.js'
import type { DevtoolsHost } from './native-simulator-devtools-host.js'
import type { OverlayPanelsView } from './overlay-panels-view.js'
import type { PlacementReconciler } from './placement-reconciler.js'
import type { ViewManagerContext } from './view-manager.js'
import type { SimulatorToolbarState } from '../../../shared/ipc-channels.js'

/**
 * NATIVE-HOST ONLY. The native simulator is a top-level WebContentsView (the
 * DeviceShell host) that IS the simulator webContents, so bridge-router resolves
 * `ap.simulatorWc = event.sender = this wc` and SIMULATOR_EVENTS flow through
 * it. It hosts per-page render-host `<webview>`s (impossible under a `<webview>`
 * guest — the whole point of Option A). Its DevTools live in the right panel
 * (the separate DevtoolsHost).
 */
export interface NativeSimulatorView {
  attachNativeSimulator(simulatorUrl: string, simWidth: number): Promise<void>
  softReloadNativeSimulator(simulatorUrl: string): boolean
  /**
   * Hot-swap stylesheets in every live render-host guest WITHOUT respawning the
   * shell (page stack / form state / focus survive). Returns false when no live
   * guest exists, so the caller falls back to a full reload.
   */
  refreshSimulatorStyles(): boolean
  detachSimulator(): void
  getSimulatorWebContentsId(): number | null
  getSimulatorWebContents(): WebContents | null
  getSimulatorProjectPath(): string | null
  /**
   * 把模拟器弹出到独立窗口 / 收回主窗口。
   *
   * 只换父窗口，不重建 WebContents —— 页面栈、表单、滚动位置全部保留。
   * 返回 false 表示当前没有可搬的模拟器视图。
   */
  setSimulatorDetached(detached: boolean): boolean
  /** 模拟器当前是否在独立窗口里。 */
  isSimulatorDetached(): boolean
  /** 独立窗口的工具栏状态（设备 / 方向 / 缩放）。 */
  getSimulatorToolbarState(): SimulatorToolbarState
  /** 独立窗口工具栏改方向。 */
  setSimulatorOrientation(orientation: 'portrait' | 'landscape'): void
  /** 独立窗口工具栏改缩放。 */
  setSimulatorZoom(zoom: number | 'auto'): void
  /** 主窗口工具栏同步过来的状态（设备 / 方向 / 缩放变化时调用）。 */
  syncSimulatorToolbarState(patch: Partial<SimulatorToolbarState>): void
  /** 模拟器独立窗口里设备区的矩形（独立窗口自己的坐标系）。`zoomPercent` 是该窗口
   * 自己算出的缩放百分比（自适应缩放要按独立窗口的设备区尺寸推导）。 */
  setSimulatorDetachedBounds(
    bounds: { x: number; y: number; width: number; height: number },
    zoomPercent?: number,
  ): void
  /** 当前可见页路由（`pagePath?k=v`）。独立窗口的路径栏打开时先读一次。 */
  getSimulatorCurrentRoute(): string
  /** 记录最新路由（simulator-current-page 服务每次推送前调用）。 */
  setSimulatorCurrentRoute(route: string): void
  /** 模拟器独立窗口的 webContents id（未打开时为 null）。 */
  getSimulatorWindowWebContentsId(): number | null
  /** 模拟器独立窗口本身（未打开时为 null）。 */
  getSimulatorWindow(): BrowserWindow | null
  /** 模拟器独立窗口的渲染进程（未打开时为 null）。 */
  getSimulatorWindowWebContents(): WebContents | null
}

export function createNativeSimulatorView(
  ctx: ViewManagerContext,
  reconciler: PlacementReconciler,
  deps: {
    safeArea: SafeAreaController
    devtoolsHost: DevtoolsHost
    overlayPanels: OverlayPanelsView
  },
): NativeSimulatorView {
  const { safeArea, devtoolsHost, overlayPanels } = deps

  let nativeSimulatorView: WebContentsView | null = null
  let nativeSimulatorProjectPath: string | null = null
  let settleNativeSimulatorReady: (() => void) | null = null
  // Whether the CURRENT simulator view's shell finished its first boot (first
  // render guest did-finish-load) — the precondition for a soft reload: only a
  // fully-booted shell has the RELAUNCH listener installed, so sending earlier
  // would silently drop the event and strand the renderer (it was told
  // "accepted" but nothing reloads). Reset on teardown/re-attach — readiness
  // never carries over to a rebuilt view.
  let nativeSimulatorShellReady = false
  // The `ipcMain.on` listener that services the `__diminaCustomApis` bridge for
  // the current native simulator webContents (see `attachNativeCustomApiBridge`).
  // Tracked so we can remove it before tearing down / re-attaching the view
  // (otherwise listeners leak across relaunch cycles).
  let nativeCustomApiBridgeHandler: ((event: IpcMainEvent, req: unknown) => void) | null = null
  // The current device zoom as a factor (zoomPercent/100), last reported by the
  // renderer via setNativeSimulatorViewBounds. Stored so nested render-host
  // `<webview>` guests attached AFTER a zoom change still pick up the correct
  // scale in `did-attach-webview`. Defaults to 1 (100%).
  let currentZoomFactor = 1
  let simulatorWebContentsId: number | null = null
  // 当前可见页路由。主窗口的路径栏由渲染层自己从启动 URL 播种，独立窗口没有
  // 启动 URL，所以这里留一份最新值给它打开时读（否则路径栏要等下一次导航才出现）。
  let simulatorCurrentRoute = ''
  // 模拟器独立窗口。null = 模拟器在主窗口里（默认）。
  let simulatorWindow: BrowserWindow | null = null
  // 独立窗口工具栏的状态。主进程是唯一权威 —— 两个窗口的工具栏都读它，
  // 所以不会各持一份互相覆盖。
  let toolbarState: SimulatorToolbarState = {
    deviceName: '',
    orientation: 'landscape',
    zoom: 85,
  }

  // 独立窗口里最后一次量到的设备区矩形（独立窗口自己的坐标系）。
  // 重建 view 后要靠它把新 view 复位 —— 面板只会在几何变化时再推一次，不能
  // 指望它在新 view 出现后立刻重发。
  let detachedBounds: layout.Bounds | null = null
  // 当前被托管在独立窗口里的 view 实例。只有实例变化时才需要重新 rehome。
  let detachedHostedView: WebContentsView | null = null

  // simulator zoom rides in `extra`: setBounds also drives the WCV zoomFactor and
  // propagates it to nested render-host guests.
  function applyNativeSimulatorBounds(
    view: WebContentsView,
    bounds: layout.Bounds,
    zoom: number,
  ): void {
    const p = layout.computeNativeSimulatorViewParams(bounds, zoom)
    currentZoomFactor = p.zoomFactor
    view.setBounds(p.bounds)
    const simWc = view.webContents
    if (!simWc.isDestroyed()) simWc.setZoomFactor(p.zoomFactor)
    try {
      for (const wc of webContents.getAllWebContents()) {
        if (wc.isDestroyed()) continue
        if (wc.hostWebContents === simWc) wc.setZoomFactor(p.zoomFactor)
      }
    } catch { /* hostWebContents unavailable; guests get zoom on attach */ }
  }

  /**
   * The single teardown path for the live native-host simulator WCV, shared by
   * relaunch (attachNativeSimulator replacing the view) and project close
   * (detachSimulator). Detaches the view from the window, then synchronously
   * clears its bridge sessions (render guests + service host + mappings) BEFORE
   * the WCV's own async close(), so the next project never re-resolves,
   * re-renders, or screenshots the outgoing guest. The sync prefix clears the
   * maps immediately; the async tail (pool / resource-server release) is observed
   * so a rejection is logged rather than swallowed. The simulatorWc 'destroyed'
   * hook in bridge-router stays as an idempotent fallback. No-op when no view is
   * live; idempotent (disposeSessionsForSimulator early-returns once a session is
   * gone), so the eager teardown here and the 'destroyed' fallback never
   * double-dispose. `label` only tags the diagnostic on the async-tail failure.
   */
  function tearDownNativeSimulatorView(label: string): void {
    const view = nativeSimulatorView
    if (!view) return
    ctx.simulatorUiExtensions?.detach(view.webContents)
    try {
      if (!view.webContents.isDestroyed()) {
        ctx.bridge?.disposeSessionsForSimulator?.(view.webContents.id)
          ?.catch((err) => console.warn(`[view-manager] dispose sessions (${label}) failed:`, err))
      }
    } catch { /* ignore */ }
    reconciler.destroyView(VIEW_ID.simulator, view)
    nativeSimulatorView = null
    nativeSimulatorShellReady = false
    // 旧实例已经销毁：托管账本清空，但 `detachedBounds` 留着给重建后的新 view 复位。
    detachedHostedView = null
    reconciler.reconcileNow()
  }

  /**
   * Remove the custom-apis bridge `ipcMain.on` listener, if any. Idempotent.
   */
  function detachNativeCustomApiBridge(): void {
    if (nativeCustomApiBridgeHandler) {
      ipcMain.removeListener(SimulatorCustomApiBridgeChannel.Request, nativeCustomApiBridgeHandler)
      nativeCustomApiBridgeHandler = null
    }
  }

  /**
   * NATIVE-HOST ONLY. The native simulator is a top-level WebContentsView with
   * NO embedder renderer, so the simulator-side `__diminaCustomApis` bridge
   * (`src/preload/runtime/custom-apis.ts`) cannot reach the host via
   * `ipcRenderer.sendToHost` — that only delivers to a `<webview>`'s embedder,
   * which is how the default path's `useCustomApiProxy` answered it. A
   * top-level WebContentsView has no embedder, and `sendToHost` does NOT loop
   * back as `ipc-message-host` on itself, so that channel never fires here.
   *
   * Under native-host the bridge instead talks to `ipcMain` directly (the same
   * way `installNativeHostBridge` issues SPAWN/PAGE_OPEN): the preload sends
   * `SimulatorCustomApiBridgeChannel.Request` via `ipcRenderer.send`, this
   * `ipcMain.on` listener answers it. We do NOT route through `IpcRegistry` /
   * the sender-policy white-list (the simulator is deliberately kept off it);
   * instead we accept the message ONLY when `event.sender` is THIS precise
   * simWc — the same trust model bridge-router uses for the simulator's own
   * SPAWN messages. The result is dispatched through the shared
   * `ctx.simulatorApis` registry and the id-correlated `Response` is posted
   * back via `simWc.send`, which the preload's `ipcRenderer.on(Response)`
   * listener settles.
   */
  function attachNativeCustomApiBridge(simWc: WebContents): void {
    // Re-attach defensively: a stale listener from a prior simWc must never
    // linger. (attachNativeSimulator already tears the old view down first.)
    detachNativeCustomApiBridge()

    const apis = ctx.simulatorApis
    if (!apis) return

    const simWcId = simWc.id
    const handler = (event: IpcMainEvent, req: unknown): void => {
      // Trust gate: only the exact native simulator webContents may drive this.
      if (event.sender.id !== simWcId) return
      const r = req as CustomApiBridgeRequest | undefined
      if (!r || typeof r.id !== 'number') return
      void handleCustomApiBridgeRequest(apis, r).then((response) => {
        if (simWc.isDestroyed()) return
        simWc.send(SimulatorCustomApiBridgeChannel.Response, response)
      }).catch(() => { /* simWc torn down mid-dispatch; drop */ })
    }

    nativeCustomApiBridgeHandler = handler
    ipcMain.on(SimulatorCustomApiBridgeChannel.Request, handler)
    // Consolidate this per-webContents teardown onto the connection layer:
    // acquiring the simWc connection makes the
    // registry track this trusted webContents, and `own()`-ing the detach ties
    // the ipcMain listener's lifetime to the connection so it's torn down
    // deterministically when the wc is destroyed (or the connection is reset),
    // instead of a bespoke `once('destroyed')`. The detach stays idempotent, so
    // the defensive re-attach path calling it directly remains safe.
    ctx.connections.acquire(simWc).own(detachNativeCustomApiBridge)
  }

  function attachNativeSimulator(simulatorUrl: string, _simWidth: number): Promise<void> {
    if (!ctx.preloadPath) {
      console.error('[workbench] attachNativeSimulator — preloadPath unset; cannot mount native simulator')
      return Promise.resolve()
    }

    // Unblock a superseded IPC invocation. Its renderer effect cleanup marks
    // that generation cancelled, so this cannot schedule a stale capture.
    settleNativeSimulatorReady?.()
    settleNativeSimulatorReady = null

    // Tear down any previous native simulator view (relaunch / re-open) through
    // the shared single teardown path. detachNativeCustomApiBridge stays here
    // (the bridge dispatcher is re-installed per attach below).
    if (nativeSimulatorView) {
      detachNativeCustomApiBridge()
      tearDownNativeSimulatorView('relaunch')
    }
    nativeSimulatorProjectPath = null

    const ready = new Promise<void>((resolve) => {
      settleNativeSimulatorReady = resolve
    })

    // Derive THIS project's session partition from the simulator URL's appId so
    // its cookies/localStorage/cache are isolated from every other project.
    // Same project → same partition (storage survives a relaunch);
    // unknown appId → the shared fallback. Configure the partition's session
    // (protocol handlers + CORS/referer policy) before any project content loads
    // on it — idempotent per partition.
    const route = parseRoute(simulatorUrl)
    // Include the project path so two projects that declare the same appId at
    // different paths get isolated partitions. The service-host window for THIS
    // project derives its partition from the same (appId, projectPath) pair so
    // render guests + service host still share one session.
    const partition = miniappPartition(route?.appId, ctx.workspace?.getProjectPath())
    configureMiniappSession(partition)

    // The simulator preload is a CJS bundle; webPreferences.preload obeys the
    // `.js` + "type":"module" ESM rule (require would be undefined), so hand the
    // top-level WebContentsView the `.cjs` sibling. contextIsolation:false +
    // sandbox:false + webviewTag:true mirror what the default `<webview>` guest
    // runs with, and the per-project `persist:miniapp-<key>` partition shares
    // storage + the session-registered preload/CORS rules with the rest of THIS
    // project's simulator (render guests + service host), never other projects'.
    const view = new WebContentsView({
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: false,
        sandbox: false,
        webviewTag: true,
        preload: cjsSiblingPreloadPath(ctx.preloadPath),
        partition,
      },
    })
    nativeSimulatorView = view
    nativeSimulatorProjectPath = ctx.workspace?.getProjectPath() || null
    // Paint the WCV surface the themed desk color (simDeskBg(): dark #121212 /
    // light #e8e8e8) so a height-resize that grows the region never flashes a
    // mismatched strip before DeviceShell's desk repaints — the WCV, the desk,
    // and the renderer placeholder behind it are all the same color.
    view.setBackgroundColor(simDeskBg())
    const simWc = view.webContents
    // Keep downstream UI bundles bound to this WCV until shared teardown.
    ctx.simulatorUiExtensions?.attach(simWc)
    // Keep the WCV surface in sync with the active color scheme. The
    // process-wide installThemeBackgroundSync() re-syncs BrowserWindows on a
    // theme switch, but this top-level WebContentsView is not a window, so its
    // creation-time backgroundColor would otherwise freeze. Mirror simDeskBg()
    // here on every nativeTheme `updated`; the listener is owned by the wc's
    // connection so it detaches when the simulator view is torn down.
    const syncDeskBg = (): void => {
      try {
        if (!simWc.isDestroyed()) view.setBackgroundColor(simDeskBg())
      } catch { /* view/wc gone */ }
    }
    nativeTheme.on('updated', syncDeskBg)
    ctx.connections.acquire(simWc).own(() => nativeTheme.removeListener('updated', syncDeskBg))

    // Service the simulator-side `__diminaCustomApis` bridge: this top-level
    // WebContentsView has no embedder renderer to proxy through, so dispatch its
    // `sendToHost` requests straight to `ctx.simulatorApis` from main.
    attachNativeCustomApiBridge(simWc)

    // DeviceShell mounts per-page render-host `<webview>`s INSIDE this view.
    // Pin them onto the SAME per-project partition as their host WCV (so render
    // and the rest of this project share one localStorage/cookie jar) and run
    // them with contextIsolation/sandbox off so the render runtime + its preload
    // share the page realm. (A top-level WebContentsView can host these guests; a
    // `<webview>` guest cannot — that's the whole point of Option A.)
    // Inset policy (`navStyle`) of each attaching guest, captured from its
    // render-host URL in will-attach (where `params.src` carries the full
    // URL) and consumed FIFO in the matching did-attach — `guestWc.getURL()` is
    // still empty there.
    // Per-attach scope: a fresh simWc + handlers are built on every (re)attach.
    // (The guest's `bgColor` query param — WeChat/Android/Harmony white-flash
    // parity — is consumed entirely outside main: device-shell.tsx's `<webview>`
    // CSS background and render-host/preload.cjs both read it directly, since
    // `WebContents` has no `setBackgroundColor` for main to call here.)
    const pendingGuestPages: GuestPageInsetPolicy[] = []
    simWc.on('will-attach-webview', (_event, webPreferences, params) => {
      ;(webPreferences as Electron.WebPreferences).partition = partition
      params.partition = partition
      webPreferences.contextIsolation = false
      ;(webPreferences as Electron.WebPreferences).sandbox = false
      pendingGuestPages.push(parseGuestPageInsetPolicy(params.src))
    })
    simWc.on('did-attach-webview', (_event, guestWc) => {
      // Scale the nested render-host page with the device zoom. The host WCV is
      // sized to the SCALED bezel rect and runs at `currentZoomFactor`, so the
      // guest must run at the same factor to lay the page out at the logical
      // device width and paint at the right scale. At 100% (default) this is a
      // no-op identity (factor 1). Newly-attached guests pick up the latest
      // zoom here; live zoom changes re-apply via setNativeSimulatorViewBounds.
      try {
        guestWc.setZoomFactor(currentZoomFactor)
      } catch { /* guest not ready; setNativeSimulatorViewBounds re-applies */ }
      // Simulate this device's CSS env(safe-area-inset-*) on the fresh guest
      // before it paints, so notch-aware page layout resolves correctly. Only
      // the top inset depends on the page (see services/safe-area): only a
      // custom-nav page borders the unsafe top zone. The policy was captured
      // from the render-host URL in will-attach (FIFO).
      const guestPage = pendingGuestPages.shift() ?? { isCustomNav: false }
      safeArea.applyToGuest(guestWc, ctx.bridge?.getDevice() ?? null, guestPage)
      // Page-level resource loads (images/fonts/page fetch) run in THIS guest's
      // network stack, never the simulator's — without this, only wx.request
      // (forwarded to the simulator) shows in the Network panel and everything
      // the page itself loads is invisible. Shares the already-attached
      // safe-area debugger session (never a second attach/detach owner).
      ctx.networkForward?.attachRenderGuest(guestWc)
      guestWc.setWindowOpenHandler(({ url }) => handleWindowOpenExternal(url))
      guestWc.on('will-navigate', (e, url) => {
        try {
          const u = new URL(url)
          if (u.protocol === 'about:') return
          if ((u.protocol === 'http:' || u.protocol === 'https:')
              && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
            return
          }
          if (u.protocol === 'file:') return
          e.preventDefault()
          if (u.protocol === 'http:' || u.protocol === 'https:') {
            void shell.openExternal(url)
          }
        } catch {
          e.preventDefault()
        }
      })
      // The outer DeviceShell loading is insufficient: slow projects attach a
      // render guest later. Resolve the renderer's attach IPC only after that
      // first mini-app page has completed its own document load.
      guestWc.once('did-finish-load', () => {
        if (nativeSimulatorView !== view || simWc.isDestroyed()) return
        // A loaded render guest means the shell booted end-to-end — from here
        // on a soft reload (RELAUNCH into this live shell) is deliverable.
        nativeSimulatorShellReady = true
        settleNativeSimulatorReady?.()
        settleNativeSimulatorReady = null
      })
      // A render-host guest only attaches after a spawn, so the service window
      // exists by now — (re)point the right-panel DevTools at it. Belt-and-braces
      // with the `onRenderEvent` path in case its emit lost the attach race.
      devtoolsHost.followServiceHost()
    })

    // The simulator loads http://localhost:<port>/simulator.html. Harden popups
    // + in-place navigation: allow the dev server origin (and about:blank /
    // file:// render hosts), route everything else to the OS browser.
    simWc.setWindowOpenHandler(({ url }) => handleWindowOpenExternal(url))
    simWc.on('will-navigate', (e, url) => {
      try {
        const u = new URL(url)
        if (u.protocol === 'about:') return
        if (u.protocol === 'file:') return
        if ((u.protocol === 'http:' || u.protocol === 'https:')
            && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
          return
        }
        e.preventDefault()
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          void shell.openExternal(url)
        }
      } catch {
        e.preventDefault()
      }
    })

    void simWc.loadURL(simulatorUrl).catch((err: unknown) => {
      console.error('[workbench] attachNativeSimulator — loadURL failed', err)
    })

    // This WebContentsView's webContents IS the simulator: the native-host
    // preload runs here and issues SPAWN, so bridge-router resolves
    // ap.simulatorWc = event.sender = this wc, and SIMULATOR_EVENTS flow back.
    simulatorWebContentsId = simWc.id

    // Forward this WCV's network requests (wx.request/download/upload run here,
    // not in the service host) into the service-host console so they show in the
    // embedded DevTools the right panel hosts. Attaches the CDP debugger; no-op
    // if the forwarder is unwired (partial test ctx) or the debugger is claimed.
    ctx.networkForward?.attachSimulator(simWc)

    // Model A: bounds come ONLY from the renderer's window-level placement
    // snapshot. The view now exists, so re-reconcile: gateReadiness admits the
    // simulator (gated hidden while its WCV was absent) and the latest desired
    // placement attaches + sizes it. Until the next snapshot it stays unadded.
    reconciler.reconcileNow()
    // 独立期间主窗口的 reconcile 会跳过这个 view（由独立窗口接管），所以重建后的
    // 新 view 不会被上面那次 reconcile 收养 —— 由主进程自己挂回独立窗口。
    if (reconciler.isDetachedView(VIEW_ID.simulator)) hostSimulatorDetached()

    // Native-host page code (console.log / wx.request / Sources) runs in the
    // hidden SERVICE HOST window, not this DeviceShell host nor the render-host
    // guests. Keep the right-panel DevTools host view stable and point it at the
    // service host so its Console/Network(fetch)/Sources reflect the logic layer.
    // (The UI/view layer's Elements equivalent is the native WXML panel +
    // render-guest highlight chain, which targets the active render guest.)
    devtoolsHost.attach()
    return ready
  }

  /**
   * 关掉独立窗口（如果有）。幂等。
   *
   * 关窗前先把模拟器搬回主窗口 —— 否则窗口销毁会连带销毁它的 contentView，
   * 模拟器的 WebContents 就没了。搬回后主窗口的 reconcile 会重新挂载它。
   */
  function closeSimulatorWindow(): void {
    const win = simulatorWindow
    if (!win) return
    simulatorWindow = null
    detachedBounds = null
    detachedHostedView = null
    reconciler.setDetachedView(VIEW_ID.simulator, false)
    if (win.isDestroyed()) return
    // 先搬回主窗口，再销毁窗口。
    const view = nativeSimulatorView
    if (view && !view.webContents.isDestroyed()) {
      reconciler.rehomeView(VIEW_ID.simulator, ctx.windows.mainWindow)
    }
    try { win.destroy() } catch { /* already gone */ }
    reconciler.reconcileNow()
  }

  /** 独立窗口里「工具栏以下整个内容区」的矩形（面板还没量出设备区时的兜底）。 */
  function detachedFillBounds(win: BrowserWindow): layout.Bounds {
    const b = win.getContentBounds()
    return { x: 0, y: SIMULATOR_TOOLBAR_H, width: b.width, height: Math.max(0, b.height - SIMULATOR_TOOLBAR_H) }
  }

  /** 用「工具栏以下的整个内容区」铺模拟器。 */
  function fillSimulatorDetachedWindow(): void {
    const view = nativeSimulatorView
    const win = simulatorWindow
    if (!view || view.webContents.isDestroyed()) return
    if (!win || win.isDestroyed()) return
    try {
      view.setBounds(detachedFillBounds(win))
    } catch { /* gone */ }
  }

  /**
   * 把当前的模拟器 view 挂进独立窗口并复位 bounds。
   *
   * 独立期间主窗口的 reconcile 会跳过模拟器（它被那个窗口接管），所以**任何
   * 新建的 view**——重新编译 / 热重载重建 DeviceShell——都不会被任何窗口收养，
   * 表现为「编译成功后独立窗口里一片空白」。托管状态与最后一次量到的矩形都由
   * 主进程记住：新 view 一出现就补挂并复位，不依赖渲染层再推一次。
   */
  function hostSimulatorDetached(): boolean {
    const view = nativeSimulatorView
    const win = simulatorWindow
    if (!view || view.webContents.isDestroyed()) return false
    if (!win || win.isDestroyed()) return false
    if (!reconciler.rehomeView(VIEW_ID.simulator, win)) return false
    detachedHostedView = view
    if (detachedBounds) applyNativeSimulatorBounds(view, detachedBounds, currentZoomFactor * 100)
    else fillSimulatorDetachedWindow()
    return true
  }

  /**
   * 模拟器弹出到独立窗口 / 收回主窗口。
   *
   * 关键：只换父窗口，不重建 WebContents。所以页面栈、表单状态、滚动位置
   * 全部保留 —— 这是「独立窗口」相对「重新打开一个模拟器」的核心价值。
   *
   * 独立期间该 view 被标记为 detached，主窗口的 placement 快照不再覆盖它
   * （否则渲染层每帧推送的主窗口坐标会把独立窗口里的布局冲掉）。
   */
  function setSimulatorDetached(detached: boolean): boolean {
    const view = nativeSimulatorView
    if (!view || view.webContents.isDestroyed()) return false

    if (detached) {
      if (simulatorWindow && !simulatorWindow.isDestroyed()) {
        simulatorWindow.focus()
        return true
      }
      const win = createSimulatorWindow(ctx.windows.mainWindow, ctx.rendererDir)
      simulatorWindow = win
      // 新窗口：上一次会话的矩形不再适用，等面板重新量。
      detachedBounds = null
      // 先标记接管，再搬 —— 中间任何一次 reconcile 都不会把它拉回主窗口。
      reconciler.setDetachedView(VIEW_ID.simulator, true)
      if (!reconciler.rehomeView(VIEW_ID.simulator, win)) {
        reconciler.setDetachedView(VIEW_ID.simulator, false)
        simulatorWindow = null
        try { win.destroy() } catch { /* ignore */ }
        return false
      }
      detachedHostedView = view
      // 独立窗口里模拟器铺满工具栏以下的内容区 —— 面板自己会量出设备区矩形
      // 并通过 `SetDetachedBounds` 发回来，这里只给一个初始值避免首帧空白。
      // 必须让出工具栏高度：窗口自己的页面（工具栏 + 路径栏）绘制在
      // contentView 之下，view 铺满整个窗口会把它整个盖住。
      fillSimulatorDetachedWindow()
      // 工具栏页面加载完再铺一次 —— 首帧时 contentBounds 可能还没稳定。
      win.webContents.once('did-finish-load', fillSimulatorDetachedWindow)
      // 模拟器搬走后，主窗口剩下的 view（editor / console）必须重新按 order
      // 挂载一次：`removeChildView` 只摘掉了模拟器，但 console 是走另一条
      // 通道挂的、不在 order 账本里，它的 z-order 会停在模拟器原来的位置，
      // 表现为「编辑器被调试面板盖住」。reconcile 会按 order 重新 addChildView。
      reconciler.reconcileNow()
      // 监听器读的是「当前 view」，重建后的新 view 也照样跟着窗口尺寸走。
      win.on('resize', fillSimulatorDetachedWindow)
      win.on('maximize', fillSimulatorDetachedWindow)
      win.on('unmaximize', fillSimulatorDetachedWindow)
      win.on('enter-full-screen', fillSimulatorDetachedWindow)
      win.on('leave-full-screen', fillSimulatorDetachedWindow)
      // 窗口关闭（用户点 ×）时把模拟器搬回主窗口，而不是让模拟器跟着消失。
      win.once('closed', () => {
        win.removeListener('resize', fillSimulatorDetachedWindow)
        win.removeListener('maximize', fillSimulatorDetachedWindow)
        win.removeListener('unmaximize', fillSimulatorDetachedWindow)
        win.removeListener('enter-full-screen', fillSimulatorDetachedWindow)
        win.removeListener('leave-full-screen', fillSimulatorDetachedWindow)
        if (simulatorWindow === win) simulatorWindow = null
        detachedBounds = null
        detachedHostedView = null
        const v = nativeSimulatorView
        if (v && !v.webContents.isDestroyed()) {
          reconciler.setDetachedView(VIEW_ID.simulator, false)
          reconciler.rehomeView(VIEW_ID.simulator, ctx.windows.mainWindow)
          reconciler.reconcileNow()
        }
        ctx.notify.simulatorDetachedChanged(false)
      })
      return true
    }

    // 收回主窗口。
    if (!simulatorWindow) {
      reconciler.setDetachedView(VIEW_ID.simulator, false)
      return true
    }
    const win = simulatorWindow
    simulatorWindow = null
    detachedBounds = null
    detachedHostedView = null
    reconciler.setDetachedView(VIEW_ID.simulator, false)
    if (!reconciler.rehomeView(VIEW_ID.simulator, ctx.windows.mainWindow)) return false
    if (!win.isDestroyed()) {
      try { win.destroy() } catch { /* ignore */ }
    }
    // 主窗口的 placement 快照会重新给出 bounds。
    reconciler.reconcileNow()
    return true
  }

  /** 工具栏状态变化时推给两个窗口（主窗口 + 独立窗口）。 */
  function broadcastToolbarState(): void {
    ctx.notify.simulatorToolbarStateChanged(toolbarState)
  }

  function syncSimulatorToolbarState(patch: Partial<SimulatorToolbarState>): void {
    toolbarState = { ...toolbarState, ...patch }
    broadcastToolbarState()
  }

  function setSimulatorOrientation(orientation: 'portrait' | 'landscape'): void {
    syncSimulatorToolbarState({ orientation })
  }

  function setSimulatorZoom(zoom: number | 'auto'): void {
    syncSimulatorToolbarState({ zoom: zoom as SimulatorToolbarState['zoom'] })
  }

  /**
   * 独立窗口里设备区的矩形。
   *
   * 独立期间模拟器不参与主窗口的 reconcile，所以它的 bounds（以及缩放）由独立
   * 窗口的渲染层直接给出（那个窗口自己的坐标系），这里原样应用。缩放必须一起
   * 应用：主窗口那条 carry `extra.zoom` 的 reconcile 路径在独立期间被跳过，
   * 只设 bounds 会让工具栏上的缩放选择毫无效果。
   */
  function setSimulatorDetachedBounds(
    bounds: { x: number; y: number; width: number; height: number },
    zoomPercent?: number,
  ): void {
    const view = nativeSimulatorView
    if (!view || view.webContents.isDestroyed()) return
    if (!simulatorWindow || simulatorWindow.isDestroyed()) return
    detachedBounds = { ...bounds }
    // 重建过的 view（重新编译 / 热重载）还没有宿主，先补挂再复位。
    if (detachedHostedView !== view && !hostSimulatorDetached()) return
    applyNativeSimulatorBounds(view, bounds, zoomPercent ?? currentZoomFactor * 100)
  }

  function softReloadNativeSimulator(simulatorUrl: string): boolean {
    if (!nativeSimulatorView || nativeSimulatorView.webContents.isDestroyed()) return false
    if (!nativeSimulatorShellReady) return false
    const payload: RelaunchPayload = { url: simulatorUrl }
    nativeSimulatorView.webContents.send(SIMULATOR_EVENTS.RELAUNCH, payload)
    return true
  }

  /**
   * Style-only hot swap: cache-bust every render-host stylesheet in place so a
   * recompiled `.css` re-applies against the already-mounted page WITHOUT
   * respawning the DeviceShell — page stack / form state / scroll / focus all
   * survive (unlike `softReloadNativeSimulator`, which reboots the app session).
   * Returns false when the shell isn't ready or no guest is live, so the caller
   * falls back to a full reload rather than silently swallowing the rebuild.
   */
  function refreshSimulatorStyles(): boolean {
    const view = nativeSimulatorView
    if (!view || view.webContents.isDestroyed() || !nativeSimulatorShellReady) return false
    return refreshGuestStylesheets(view)
  }

  function detachSimulator(): void {
    settleNativeSimulatorReady?.()
    settleNativeSimulatorReady = null
    devtoolsHost.stopFollowing()
    detachNativeCustomApiBridge()
    // 独立窗口随模拟器一起关掉 —— 否则会留下一个空窗口。
    closeSimulatorWindow()
    // Stop Elements forwarding (detaches only the debugger sessions IT attached;
    // safe-area's sessions are untouched). Idempotent — the host 'destroyed'
    // handler may have already run.
    devtoolsHost.stopElementsForwarding()
    // Stop forwarding the simulator WCV's network (its debugger is detached as
    // the view is closed below, but drop our session deterministically first).
    // Also drop the DevTools front-end host — its wc is destroyed below; a stale
    // ref would make the forwarder dispatch into a dead wc instead of falling
    // back to the console.
    ctx.networkForward?.detachSimulator()
    ctx.networkForward?.setDevtoolsHost(null)
    // Native-host simulator content view (no-op in the default path) — same
    // single teardown path as relaunch. detachNativeCustomApiBridge was already
    // called above.
    tearDownNativeSimulatorView('close')
    overlayPanels.hidePopover()
    // Drop the settings view too — the previous detachAllViews() did.
    overlayPanels.destroySettings()
    // Destroy the right-panel DevTools front-end host — its wc is closed here.
    devtoolsHost.destroyHostView()
    simulatorWebContentsId = null
    nativeSimulatorProjectPath = null
  }

  reconciler.registerView(VIEW_ID.simulator, {
    getView: () => nativeSimulatorView,
    gateHidden: () => !nativeSimulatorView,
    applyBounds: (view, bounds, extra) => applyNativeSimulatorBounds(view, bounds, extra?.zoom ?? 1),
  })

  return {
    attachNativeSimulator,
    softReloadNativeSimulator,
    refreshSimulatorStyles,
    detachSimulator,
    getSimulatorWebContentsId: () => simulatorWebContentsId,
    getSimulatorWebContents: () => {
      if (simulatorWebContentsId == null) return null
      const wc = webContents.fromId(simulatorWebContentsId)
      return wc && !wc.isDestroyed() ? wc : null
    },
    getSimulatorProjectPath: () => nativeSimulatorProjectPath,
    setSimulatorDetached,
    isSimulatorDetached: () => simulatorWindow !== null && !simulatorWindow.isDestroyed(),
    getSimulatorToolbarState: () => toolbarState,
    setSimulatorOrientation,
    setSimulatorZoom,
    syncSimulatorToolbarState,
    setSimulatorDetachedBounds,
    getSimulatorCurrentRoute: () => simulatorCurrentRoute,
    setSimulatorCurrentRoute: (route) => { simulatorCurrentRoute = route },
    getSimulatorWindowWebContentsId: () =>
      simulatorWindow && !simulatorWindow.isDestroyed() ? simulatorWindow.webContents.id : null,
    getSimulatorWindow: () => (simulatorWindow && !simulatorWindow.isDestroyed() ? simulatorWindow : null),
    getSimulatorWindowWebContents: () => {
      if (!simulatorWindow || simulatorWindow.isDestroyed()) return null
      const wc = simulatorWindow.webContents
      return wc.isDestroyed() ? null : wc
    },
  }
}
