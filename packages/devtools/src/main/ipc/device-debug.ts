import type { Disposable } from '@dimina-kit/electron-deck/main'
import { BrowserWindow, WebContentsView, type WebContents } from 'electron'
import { DeviceDebugChannel } from '../../shared/ipc-channels-device-debug.js'
import {
  DeviceDebugDevtoolsViewSchema,
  DeviceDebugReloadSchema,
  DeviceDebugSourceSchema,
  DeviceDebugStatusSchema,
  DeviceDebugToggleSchema,
} from '../../shared/ipc-schemas-device-debug.js'
import { validate } from '../utils/ipc-schema.js'
import { IpcRegistry, type SenderPolicy } from '../utils/ipc-registry.js'
import { toIpcContextSource, type IpcInput } from '../utils/ipc-context-source.js'
import { createDeviceDebugManager } from '../services/device-debug/session.js'
import { handleDeviceDebugSource } from '../services/device-debug/source-bridge.js'
import { toDeviceDebugSessionUser } from '../services/device-debug/session-user.js'
import type { AuthSession } from '../services/auth/index.js'
import { CONFIGURE_EMBEDDED_DEVTOOLS_SCRIPT } from '../services/device-debug/devtools-frontend-script.js'
import { createDeviceDebugWindow } from '../windows/device-debug-window/index.js'

export interface DeviceDebugIpcDeps {
  senderPolicy?: SenderPolicy
  rendererDir: string
  windows: { readonly mainWindow: BrowserWindow }
  auth?: { current(): AuthSession | null } | null
  compileLogBuffer?: {
    read(opts?: { afterSeq?: number; limit?: number }): {
      entries: Array<{ seq: number; at: number; stream: 'stdout' | 'stderr'; text: string }>
    }
  }
}

export function registerDeviceDebugIpc(input: IpcInput<DeviceDebugIpcDeps>): Disposable {
  let requester: WebContents | null = null
  let debugWindow: BrowserWindow | null = null
  let disposed = false
  let activeCompileBuffer: {
    read(opts?: { afterSeq?: number; limit?: number }): {
      entries: Array<{ seq: number; at: number; stream: 'stdout' | 'stderr'; text: string }>
    }
  } | null = null
  let devtoolsView: WebContentsView | null = null
  let devtoolsWindow: BrowserWindow | null = null
  let devtoolsLoadedUrl = ''
  let devtoolsAttached = false

  function hideDevtoolsView(): void {
    if (devtoolsView && devtoolsWindow && !devtoolsWindow.isDestroyed()) {
      try {
        devtoolsWindow.contentView.removeChildView(devtoolsView)
      } catch { /* already removed */ }
    }
    devtoolsAttached = false
  }

  function destroyDevtoolsView(): void {
    hideDevtoolsView()
    const view = devtoolsView
    devtoolsView = null
    devtoolsWindow = null
    devtoolsLoadedUrl = ''
    if (view) {
      try {
        view.webContents.close()
      } catch { /* already closed */ }
    }
  }

  async function handleDevtoolsView(
    sender: WebContents,
    payload: {
      visible: boolean
      x: number
      y: number
      width: number
      height: number
      reload?: boolean
    },
  ): Promise<{ url?: string }> {
    if (!payload.visible) {
      hideDevtoolsView()
      return {}
    }
    const win = BrowserWindow.fromWebContents(sender)
    if (!win || win.isDestroyed()) throw new Error('真机调试窗口不可用')
    if (devtoolsView && devtoolsWindow && devtoolsWindow !== win) destroyDevtoolsView()
    if (!devtoolsView) {
      devtoolsView = new WebContentsView({
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: false,
        },
      })
      devtoolsWindow = win
      devtoolsView.webContents.on('did-finish-load', () => {
        const view = devtoolsView
        if (!view || view.webContents.isDestroyed()) return
        void view.webContents.executeJavaScript(CONFIGURE_EMBEDDED_DEVTOOLS_SCRIPT).catch(() => {})
      })
      win.once('closed', () => {
        if (devtoolsWindow === win) destroyDevtoolsView()
      })
    }
    const endpoint = await manager.getDevtoolsEndpoint()
    const url = `devtools://devtools/bundled/inspector.html?ws=127.0.0.1:${endpoint.port}${endpoint.targetPath}`
    if (devtoolsLoadedUrl !== url || payload.reload) {
      devtoolsLoadedUrl = url
      void devtoolsView.webContents.loadURL(url).catch(() => {
        devtoolsLoadedUrl = ''
      })
    }
    if (!devtoolsAttached) {
      win.contentView.addChildView(devtoolsView)
      devtoolsAttached = true
    }
    devtoolsView.setBounds({
      x: Math.round(payload.x),
      y: Math.round(payload.y),
      width: Math.max(1, Math.round(payload.width)),
      height: Math.max(1, Math.round(payload.height)),
    })
    return { url }
  }

  const sendToRenderer = (wc: WebContents | null, channel: string, payload: unknown): void => {
    if (!wc || wc.isDestroyed()) return
    try {
      wc.send(channel, payload)
    } catch {
      // window closed mid-send
    }
  }

  const manager = createDeviceDebugManager({
    onEvent: (event) => {
      if (event.type === 'status' || event.type === 'clear') {
        sendToRenderer(requester, DeviceDebugChannel.Event, event)
      }
      if (debugWindow && !debugWindow.isDestroyed()) {
        sendToRenderer(debugWindow.webContents, DeviceDebugChannel.Event, event)
      }
    },
  })

  const snapshotRegistry = new IpcRegistry(
    (sender) =>
      debugWindow != null
      && !debugWindow.isDestroyed()
      && sender.id === debugWindow.webContents.id,
  ).handle(DeviceDebugChannel.Snapshot, (_event, ...args: unknown[]) => {
    validate(DeviceDebugChannel.Snapshot, DeviceDebugStatusSchema, args)
    return manager.getSnapshot()
  }).handle(DeviceDebugChannel.Source, (_event, ...args: unknown[]) => {
    const [op, payload] = validate(DeviceDebugChannel.Source, DeviceDebugSourceSchema, args)
    if (op === 'compile:snapshot') {
      if (!activeCompileBuffer) return []
      return activeCompileBuffer.read({ afterSeq: 0, limit: 1000 }).entries.map((entry) => ({
        at: entry.at,
        stream: entry.stream,
        text: entry.text,
        seq: entry.seq,
      }))
    }
    return handleDeviceDebugSource(manager, op, payload)
  }).handle(DeviceDebugChannel.Reload, (_event, ...args: unknown[]) => {
    validate(DeviceDebugChannel.Reload, DeviceDebugReloadSchema, args)
    return manager.reload()
  }).handle(DeviceDebugChannel.DevtoolsView, (event, ...args: unknown[]) => {
    const [payload] = validate(DeviceDebugChannel.DevtoolsView, DeviceDebugDevtoolsViewSchema, args)
    return handleDevtoolsView(event.sender, payload)
  })

  function closeDebugWindow(): void {
    const win = debugWindow
    debugWindow = null
    if (win && !win.isDestroyed()) win.close()
  }

  function ensureDebugWindow(rendererDir: string): BrowserWindow {
    if (debugWindow && !debugWindow.isDestroyed()) {
      if (debugWindow.isMinimized()) debugWindow.restore()
      debugWindow.show()
      debugWindow.focus()
      return debugWindow
    }
    const win = createDeviceDebugWindow(rendererDir)
    debugWindow = win
    win.on('closed', () => {
      if (devtoolsWindow === win) destroyDevtoolsView()
      if (debugWindow === win) debugWindow = null
      if (!disposed && manager.getStatus().running) {
        void manager.stop()
      }
    })
    return win
  }

  const registry = new IpcRegistry(toIpcContextSource(input))
    .handleRouted(DeviceDebugChannel.Status, (_ctx, _event, ...args: unknown[]) => {
      validate(DeviceDebugChannel.Status, DeviceDebugStatusSchema, args)
      return manager.getStatus()
    })
    .handleRouted(DeviceDebugChannel.Toggle, (ctx, event, ...args: unknown[]) => {
      const [target] = validate(DeviceDebugChannel.Toggle, DeviceDebugToggleSchema, args)
      requester = event.sender
      activeCompileBuffer = ctx.compileLogBuffer ?? null
      const wasRunning = manager.getStatus().running
      if (!wasRunning) {
        ensureDebugWindow(ctx.rendererDir)
      }
      const sessionUser = toDeviceDebugSessionUser(ctx.auth?.current() ?? null)
      return manager.toggle(target, sessionUser).then((status) => {
        if (wasRunning) closeDebugWindow()
        return status
      })
    })

  return {
    dispose: () => {
      disposed = true
      manager.dispose()
      destroyDevtoolsView()
      closeDebugWindow()
      registry.dispose()
      snapshotRegistry.dispose()
    },
  }
}
