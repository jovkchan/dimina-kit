/**
 * Saving MCP settings must reconcile the live server, not defer to a restart.
 *
 * The switch and the port are meant to take effect on save: the settings IPC
 * handler forwards the saved `mcp` slice to the runtime, which starts, stops or
 * restarts the server. Without this the user had to restart the whole app.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const stub = vi.hoisted(() => {
  type Handler = (...args: unknown[]) => unknown
  const handled = new Map<string, Handler>()
  return {
    handled,
    applyMcpRuntimeSettings: vi.fn(),
    saveWorkbenchSettings: vi.fn(),
    app: {
      isPackaged: false,
      commandLine: { getSwitchValue: vi.fn(() => '') },
      relaunch: vi.fn(),
      quit: vi.fn(),
    },
    ipcMain: {
      handle: vi.fn((channel: string, fn: Handler) => {
        handled.set(channel, fn)
      }),
      removeHandler: vi.fn((channel: string) => {
        handled.delete(channel)
      }),
      on: vi.fn(),
      removeListener: vi.fn(),
      removeAllListeners: vi.fn(),
    },
  }
})

vi.mock('electron', () => ({
  app: stub.app,
  ipcMain: stub.ipcMain,
  default: { app: stub.app, ipcMain: stub.ipcMain },
}))

vi.mock('../services/settings/index.js', () => ({
  loadWorkbenchSettings: vi.fn(() => ({
    theme: 'system',
    cdp: { enabled: false, port: 9222 },
    mcp: { enabled: false, port: 7789 },
    compile: { autoBuild: true },
    preview: { autoReload: true },
    lastCreateBaseDir: null,
    server: { profiles: [], selectedId: null },
    git: { baseUrl: '', group: '', tokenEnc: null },
  })),
  saveWorkbenchSettings: stub.saveWorkbenchSettings,
  applyTheme: vi.fn(),
}))

vi.mock('../services/mcp/status.js', () => ({
  getMcpStatus: vi.fn(() => ({ running: false, port: null, error: null })),
}))

vi.mock('../services/mcp/runtime.js', () => ({
  applyMcpRuntimeSettings: stub.applyMcpRuntimeSettings,
}))

beforeEach(() => {
  stub.handled.clear()
  stub.applyMcpRuntimeSettings.mockClear()
  stub.saveWorkbenchSettings.mockClear()
  vi.resetModules()
})

async function setupSettings() {
  const { registerSettingsIpc } = await import('./settings.js')
  return registerSettingsIpc({
    views: {} as never,
    notify: {} as never,
    workspace: {} as never,
    rendererDir: '/tmp/renderer',
    senderPolicy: undefined,
  } as never)
}

const savedSettings = {
  cdp: { enabled: false, port: 9222 },
  mcp: { enabled: true, port: 7790 },
  compile: { autoBuild: true },
  preview: { autoReload: true },
  theme: 'system',
  lastCreateBaseDir: null,
  server: { profiles: [], selectedId: null },
  git: { baseUrl: '', group: '', tokenEnc: null },
}

describe('registerSettingsIpc: workbenchSettings:save', () => {
  it('reconciles the MCP runtime with the saved settings', async () => {
    const disposable = await setupSettings()
    const handler = stub.handled.get('workbenchSettings:save')
    expect(handler, 'save handler must be registered').toBeDefined()

    await handler!({}, savedSettings)

    expect(stub.saveWorkbenchSettings).toHaveBeenCalledWith(savedSettings)
    expect(stub.applyMcpRuntimeSettings).toHaveBeenCalledWith({ enabled: true, port: 7790 })
    await disposable.dispose()
  })
})
