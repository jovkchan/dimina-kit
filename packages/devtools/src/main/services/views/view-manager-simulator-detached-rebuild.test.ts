/**
 * 模拟器在独立窗口里被重建（重新编译 / 热重载）后，新 view 必须挂回独立窗口。
 *
 * 独立期间主窗口的 reconcile 会跳过模拟器（`setDetachedView(true)`），所以重建
 * 出来的新 WebContentsView 不会被主窗口收养 —— 而独立窗口的 bounds 通道只做
 * `setBounds`，不负责 addChildView。两者都不做，新 view 就成了一个没有宿主的
 * 孤儿：页面照常加载，窗口里却只有一块空白（真实现象：主窗口点「重新编译」成功
 * 后，独立模拟器窗口一片空白）。
 *
 * 修复后主进程自己记住「托管在哪 + 最后一次量到的矩形」，新 view 一出现就补挂并
 * 复位，不依赖渲染层再推一次。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

type StubWebContents = {
  destroyed: boolean
  id: number
  isDestroyed: () => boolean
  close: ReturnType<typeof vi.fn>
  loadURL: ReturnType<typeof vi.fn>
  loadFile: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  once: ReturnType<typeof vi.fn>
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  setZoomFactor: ReturnType<typeof vi.fn>
  send: ReturnType<typeof vi.fn>
  getURL: () => string
}
type StubView = {
  webContents: StubWebContents
  setBounds: ReturnType<typeof vi.fn>
  setBackgroundColor: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
}

const constructed: StubView[] = []

vi.mock('electron', () => {
  let nextId = 1
  class WebContentsView {
    webContents: StubWebContents
    setBounds = vi.fn()
    setBackgroundColor = vi.fn()
    setVisible = vi.fn()
    constructor(_opts?: unknown) {
      const id = nextId++
      this.webContents = {
        destroyed: false,
        id,
        isDestroyed() { return this.destroyed },
        close: vi.fn(function (this: StubWebContents) { this.destroyed = true }),
        loadURL: vi.fn(() => Promise.resolve()),
        loadFile: vi.fn(() => Promise.resolve()),
        on: vi.fn(),
        once: vi.fn(),
        setWindowOpenHandler: vi.fn(),
        setZoomFactor: vi.fn(),
        send: vi.fn(),
        getURL: () => 'http://localhost:7788/simulator.html',
      }
      constructed.push(this as unknown as StubView)
    }
  }
  const ipcMain = { on: vi.fn(), removeListener: vi.fn(), handle: vi.fn(), removeHandler: vi.fn() }
  return {
    WebContentsView,
    ipcMain,
    shell: { openExternal: vi.fn() },
    nativeTheme: { shouldUseDarkColors: false, on: vi.fn(), removeListener: vi.fn() },
    webContents: { fromId: vi.fn(() => undefined), getAllWebContents: vi.fn(() => []) },
    default: { ipcMain },
  }
})

vi.mock('../../utils/paths.js', () => ({
  mainPreloadPath: '/stub/preload.js',
  hostToolbarRuntimePreloadPath: '/stub/host-toolbar-preload.js',
  hostSidebarRuntimePreloadPath: '/stub/host-sidebar-preload.js',
  hostDialogRuntimePreloadPath: '/stub/host-dialog-preload.js',
  cjsSiblingPreloadPath: (p: string) => p.replace(/\.js$/, '.cjs'),
  devtoolsPackageRoot: '/stub/devtools-pkg-root',
}))

type StubWindow = {
  id: number
  contentView: { addChildView: ReturnType<typeof vi.fn>; removeChildView: ReturnType<typeof vi.fn>; children: unknown[] }
  addChildView: ReturnType<typeof vi.fn>
  removeChildView: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
  isDestroyed: () => boolean
  getContentBounds: () => { x: number; y: number; width: number; height: number }
  on: ReturnType<typeof vi.fn>
  once: ReturnType<typeof vi.fn>
  removeListener: ReturnType<typeof vi.fn>
  webContents: { id: number; once: ReturnType<typeof vi.fn>; isDestroyed: () => boolean }
}

const simWindows: StubWindow[] = []

vi.mock('../../windows/simulator-window/index.js', () => ({
  SIMULATOR_TOOLBAR_H: 45,
  createSimulatorWindow: () => {
    const addChildView = vi.fn()
    const removeChildView = vi.fn()
    const win: StubWindow = {
      id: 900 + simWindows.length,
      contentView: { addChildView, removeChildView, children: [] },
      addChildView,
      removeChildView,
      destroy: vi.fn(),
      focus: vi.fn(),
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1400, height: 900 }),
      on: vi.fn(),
      once: vi.fn(),
      removeListener: vi.fn(),
      webContents: { id: 800 + simWindows.length, once: vi.fn(), isDestroyed: () => false },
    }
    simWindows.push(win)
    return win
  },
}))

// Import AFTER mocks so view-manager picks up the stubs.
import { createViewManager } from './view-manager.js'
import { simulatorBounds } from './placement-test-driver.js'
import { createConnectionRegistry } from '@dimina-kit/electron-deck/main'

const SIM_URL = 'http://localhost:7788/simulator.html?appId=detached-rebuild'

function makeContext() {
  const addChildView = vi.fn()
  const removeChildView = vi.fn()
  const contentView = { addChildView, removeChildView, children: [] }
  const mainWindow = {
    destroyed: false,
    contentView,
    isDestroyed() { return this.destroyed },
    getContentSize: () => [1280, 980],
  }
  const notify = {
    popoverInit: vi.fn(),
    popoverClosed: vi.fn(),
    hostToolbarHeightChanged: vi.fn(),
    simulatorDetachedChanged: vi.fn(),
  }
  return {
    addChildView,
    ctx: {
      windows: {
        mainWindow: mainWindow as unknown as import('electron').BrowserWindow,
      } as import('../window-service.js').WindowService,
      rendererDir: '/stub/renderer',
      panels: ['console', 'wxml', 'storage', 'appdata'],
      notify: notify as unknown as import('../notifications/renderer-notifier.js').RendererNotifier,
      connections: createConnectionRegistry(),
      preloadPath: '/stub/sim-preload.js',
    },
  }
}

function addsOf(addChildView: ReturnType<typeof vi.fn>, view: StubView): unknown[][] {
  return addChildView.mock.calls.filter((c) => c[0] === view)
}

beforeEach(() => {
  constructed.length = 0
  simWindows.length = 0
})

describe('detached simulator: a rebuilt WCV is hosted by the detached window again', () => {
  it('re-homes the view created by a recompile and restores its last known rect', () => {
    const { addChildView, ctx } = makeContext()
    const mgr = createViewManager(ctx)

    void mgr.attachNativeSimulator(SIM_URL, 375)
    const firstSimulatorView = constructed[0]!
    simulatorBounds(mgr, { x: 0, y: 0, width: 375, height: 812, zoom: 0.85 })
    expect(addsOf(addChildView, firstSimulatorView).length, 'the docked simulator mounts in the main window').toBe(1)

    expect(mgr.setSimulatorDetached(true)).toBe(true)
    const simWindow = simWindows[0]!
    expect(
      simWindow.addChildView.mock.calls.filter((c) => c[0] === firstSimulatorView).length,
      'detaching moves the live view into the simulator window',
    ).toBe(1)

    // The detached panel measures its device region and publishes the rect.
    mgr.setSimulatorDetachedBounds({ x: 12, y: 45, width: 800, height: 600 }, 85)

    // Recompile: attachNativeSimulator tears the old view down and builds a new one.
    void mgr.attachNativeSimulator(SIM_URL, 375)
    const rebuilt = constructed[2]!
    expect(rebuilt, 'a recompile must build a fresh simulator view').not.toBe(firstSimulatorView)

    expect(
      addsOf(addChildView, rebuilt).length,
      'the main window must NOT adopt a view owned by the detached window',
    ).toBe(0)
    expect(
      simWindow.addChildView.mock.calls.filter((c) => c[0] === rebuilt).length,
      'the rebuilt view must be mounted into the detached window — otherwise it is an orphan and the window stays blank',
    ).toBe(1)
    // Geometry is restored from what the panel last published, not left unset.
    expect(rebuilt.setBounds, 'the rebuilt view must get bounds without waiting for another publish').toHaveBeenCalled()
    expect(rebuilt.webContents.setZoomFactor).toHaveBeenCalledWith(0.85)
  })

  it('a detached-bounds publish adopted by a rebuilt view also re-hosts it', () => {
    const { ctx } = makeContext()
    const mgr = createViewManager(ctx)

    void mgr.attachNativeSimulator(SIM_URL, 375)
    simulatorBounds(mgr, { x: 0, y: 0, width: 375, height: 812, zoom: 1 })
    expect(mgr.setSimulatorDetached(true)).toBe(true)
    const simWindow = simWindows[0]!

    void mgr.attachNativeSimulator(SIM_URL, 375)
    const rebuilt = constructed[2]!

    // The panel re-publishes after the rebuild (resize / device change).
    mgr.setSimulatorDetachedBounds({ x: 0, y: 45, width: 900, height: 700 }, 100)

    expect(
      simWindow.addChildView.mock.calls.filter((c) => c[0] === rebuilt).length,
      'the bounds channel is the second entry point a rebuilt view must pass through',
    ).toBe(1)
  })
})
