/**
 * Runtime lifecycle for the MCP server.
 *
 * The server used to be created once at boot from the settings file, so
 * toggling the switch or changing the port only took effect after a restart.
 * This manager owns the live instance instead: `apply()` reconciles the
 * running server with the settings the user just saved, starting, stopping or
 * restarting it as needed.
 *
 * Reconciliation is idempotent — applying the same settings twice is a no-op —
 * so the settings save path can call it unconditionally.
 */

import type { Disposable } from '@dimina-kit/electron-deck/main'
import { startMcpServer } from './server.js'
import type { McpServerHosts } from './server.js'
import { recordMcpStopped } from './status.js'

export interface McpRuntimeSettings {
  enabled: boolean
  port: number
}

export interface McpRuntimeDeps {
  hosts: McpServerHosts
  /** CDP port the tools connect to; read per start so a changed port is honoured. */
  resolveCdpPort(): number
}

export interface McpRuntime {
  /** Reconcile the running server with `settings`. */
  apply(settings: McpRuntimeSettings): void
  /** Stop the server if it is running. */
  dispose(): void
}

export function createMcpRuntime(deps: McpRuntimeDeps): McpRuntime {
  let running: { port: number; disposable: Disposable } | null = null

  function stop(): void {
    if (!running) return
    const current = running
    running = null
    void current.disposable.dispose()
    recordMcpStopped()
  }

  function start(port: number): void {
    running = {
      port,
      disposable: startMcpServer(deps.resolveCdpPort(), port, deps.hosts),
    }
  }

  const runtime: McpRuntime = {
    apply(settings) {
      if (!settings.enabled) {
        stop()
        return
      }
      if (running && running.port === settings.port) return
      // A port change is a restart: the old listener must release the port
      // before the new one binds, or the new start fails with EADDRINUSE.
      stop()
      start(settings.port)
    },
    dispose() {
      stop()
      // Drop the published handle too: a settings save arriving after teardown
      // must not restart a server whose app is going away.
      if (activeRuntime === runtime) activeRuntime = null
    },
  }
  return runtime
}

/**
 * The runtime the settings save path drives.
 *
 * Settings IPC is registered per window and has no handle on the app
 * bootstrap, so the one live runtime is published here instead. A save that
 * arrives before the app installed it (or after teardown) is a no-op rather
 * than an error — the next boot applies the persisted settings anyway.
 */
let activeRuntime: McpRuntime | null = null

export function setActiveMcpRuntime(runtime: McpRuntime | null): void {
  activeRuntime = runtime
}

/** Reconcile the live server with freshly saved settings. */
export function applyMcpRuntimeSettings(settings: McpRuntimeSettings): void {
  activeRuntime?.apply(settings)
}
