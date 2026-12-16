import { describe, expect, it, vi } from 'vitest'
import type { DeviceDebugManager } from './session.js'
import { handleDeviceDebugSource } from './source-bridge.js'

function createManager() {
  const renderEval = vi.fn()
  const serviceEval = vi.fn()
  const manager = {
    getStatus: () => ({
      running: true,
      phase: 'running',
      message: 'running',
      appId: 'wx_demo',
      name: 'Demo',
    }),
    getSnapshot: () => ({ status: manager.getStatus(), logs: [] }),
    toggle: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
    renderEval,
    serviceEval,
  } as unknown as DeviceDebugManager
  return { manager, renderEval, serviceEval }
}

describe('handleDeviceDebugSource', () => {
  it('normalizes the render-side WXML tree array into a single panel tree', async () => {
    const { manager, renderEval } = createManager()
    renderEval.mockResolvedValue(JSON.stringify([
      {
        tagName: 'pages/index/index',
        attrs: {},
        children: [{ tagName: '#shadow-root', attrs: {}, children: [] }],
      },
    ]))
    const tree = await handleDeviceDebugSource(manager, 'wxml:snapshot', undefined)
    expect(tree).toMatchObject({ tagName: 'pages/index/index' })
  })

  it('maps service getCurrentPages() output to an AppDataSnapshot', async () => {
    const { manager, serviceEval } = createManager()
    serviceEval.mockResolvedValue(JSON.stringify({
      ok: true,
      pages: [
        {
          bridgeId: 'bridge_1',
          moduleId: 'page_1',
          pagePath: 'pages/index/index',
          data: { message: 'Hello' },
        },
      ],
    }))
    const snapshot = await handleDeviceDebugSource(manager, 'appdata:snapshot', undefined)
    expect(snapshot).toEqual({
      bridges: [{ id: 'bridge_1', pagePath: 'pages/index/index' }],
      entries: { bridge_1: { page_1: { message: 'Hello' } } },
    })
  })

  it('prefixes device storage keys with the active appId and strips it on writes', async () => {
    const { manager, serviceEval } = createManager()
    serviceEval.mockResolvedValueOnce(JSON.stringify({
      ok: true,
      keys: [{ key: 'token', value: 'abc' }],
    }))
    const items = await handleDeviceDebugSource(manager, 'storage:snapshot', undefined)
    expect(items).toEqual([{ key: 'wx_demo_token', value: 'abc' }])

    serviceEval.mockResolvedValueOnce(JSON.stringify({ ok: true }))
    const result = await handleDeviceDebugSource(manager, 'storage:set', {
      key: 'wx_demo_token',
      value: 'next',
    })
    expect(result).toEqual({ ok: true })
    expect(serviceEval.mock.calls[1]?.[0]).toContain('wx.setStorageSync("token","next")')
  })

  it('surfaces a device-side eval failure instead of returning partial data', async () => {
    const { manager, serviceEval } = createManager()
    serviceEval.mockResolvedValue(JSON.stringify({ ok: false, error: 'runtime not running' }))
    await expect(handleDeviceDebugSource(manager, 'appdata:snapshot', undefined)).rejects.toThrow(
      'runtime not running',
    )
  })
})
