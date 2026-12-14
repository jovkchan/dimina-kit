/**
 * MCP runtime lifecycle: the switch and the port take effect on save.
 *
 * Contracts pinned here:
 *  - enabling starts the server once; applying the same settings again does
 *    not start a second one
 *  - disabling stops the running server
 *  - changing the port stops the old server BEFORE starting the new one, so
 *    the new bind cannot fail with EADDRINUSE
 *  - dispose stops whatever is running
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Disposable } from '@dimina-kit/electron-deck/main'

const started: { cdpPort: number; mcpPort: number }[] = []
const disposed: number[] = []

vi.mock('./server.js', () => ({
  startMcpServer: vi.fn((cdpPort: number, mcpPort: number): Disposable => {
    started.push({ cdpPort, mcpPort })
    return {
      dispose: () => { disposed.push(mcpPort) },
    }
  }),
}))

vi.mock('./status.js', () => ({
  recordMcpStopped: vi.fn(),
}))

import { createMcpRuntime, setActiveMcpRuntime, applyMcpRuntimeSettings } from './runtime.js'
import type { McpServerHosts } from './server.js'

const hosts = {} as McpServerHosts

function runtime(cdpPort = 9222) {
  return createMcpRuntime({ hosts, resolveCdpPort: () => cdpPort })
}

beforeEach(() => {
  started.length = 0
  disposed.length = 0
})

describe('createMcpRuntime', () => {
  it('starts once when enabled and stays put on a repeated apply', () => {
    const mcp = runtime()
    mcp.apply({ enabled: true, port: 7789 })
    mcp.apply({ enabled: true, port: 7789 })
    expect(started).toEqual([{ cdpPort: 9222, mcpPort: 7789 }])
  })

  it('does not start while disabled', () => {
    runtime().apply({ enabled: false, port: 7789 })
    expect(started).toEqual([])
  })

  it('stops the running server when disabled', () => {
    const mcp = runtime()
    mcp.apply({ enabled: true, port: 7789 })
    mcp.apply({ enabled: false, port: 7789 })
    expect(disposed).toEqual([7789])
  })

  it('releases the old port before binding the new one', () => {
    const mcp = runtime()
    mcp.apply({ enabled: true, port: 7789 })
    mcp.apply({ enabled: true, port: 7790 })
    expect(disposed).toEqual([7789])
    expect(started).toEqual([
      { cdpPort: 9222, mcpPort: 7789 },
      { cdpPort: 9222, mcpPort: 7790 },
    ])
  })

  it('reads the CDP port at start time, so a changed port is honoured', () => {
    let cdpPort = 9222
    const mcp = createMcpRuntime({ hosts, resolveCdpPort: () => cdpPort })
    mcp.apply({ enabled: true, port: 7789 })
    cdpPort = 9333
    mcp.apply({ enabled: true, port: 7790 })
    expect(started.map((s) => s.cdpPort)).toEqual([9222, 9333])
  })

  it('dispose stops the running server', () => {
    const mcp = runtime()
    mcp.apply({ enabled: true, port: 7789 })
    mcp.dispose()
    expect(disposed).toEqual([7789])
  })

  it('a settings save after dispose does not restart the server', () => {
    const mcp = runtime()
    setActiveMcpRuntime(mcp)
    mcp.apply({ enabled: true, port: 7789 })
    mcp.dispose()
    applyMcpRuntimeSettings({ enabled: true, port: 7790 })
    expect(started).toEqual([{ cdpPort: 9222, mcpPort: 7789 }])
  })
})
