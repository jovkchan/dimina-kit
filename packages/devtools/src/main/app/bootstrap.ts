import { app, protocol } from 'electron'
import { ELECTRON_RUNTIME_SCHEMES } from '@dimina-kit/electron-runtime'
import { DEFAULT_CDP_PORT } from '../../shared/constants.js'
import { loadWorkbenchSettings } from '../services/settings/index.js'

let difileSchemeRegistered = false
const epipeGuardedStreams = new WeakSet<NodeJS.WriteStream>()

/**
 * Register privileged custom schemes before `app.whenReady`.
 *
 * Electron allows only one process-global `registerSchemesAsPrivileged` call, so
 * this merges the runtime's `difile` + `dmb-resource` descriptors (required for
 * render-host documents / ES module fetches on `dmb-resource://`) and keeps
 * `bypassCSP` on `difile` for the simulator temp-file path.
 *
 * Idempotent — subsequent calls are no-ops because Electron throws if schemes
 * are registered twice.
 */
export function registerDifileScheme(): void {
  if (difileSchemeRegistered) return
  difileSchemeRegistered = true
  protocol.registerSchemesAsPrivileged(
    ELECTRON_RUNTIME_SCHEMES.map((entry) => (
      entry.scheme === 'difile'
        ? {
            scheme: entry.scheme,
            privileges: {
              ...entry.privileges,
              bypassCSP: true,
            },
          }
        : { scheme: entry.scheme, privileges: { ...entry.privileges } }
    )),
  )
}

/**
 * Suppress EPIPE errors on stdout/stderr.
 * Call at the very top of your entry file, before any imports that may write.
 */
export function suppressEpipe(
  streams: NodeJS.WriteStream[] = [process.stdout, process.stderr],
): void {
  for (const stream of streams) {
    if (epipeGuardedStreams.has(stream)) continue
    epipeGuardedStreams.add(stream)
    stream.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EPIPE') return
      throw err
    })
  }
}

/**
 * Silence Electron's built-in "Insecure Content-Security-Policy" dev warning.
 *
 * In dev (unpackaged) the renderer is served from the Vite dev server, which
 * does not ship a strict CSP header, so Electron prints its `Electron Security
 * Warning (Insecure Content-Security-Policy)` notice in every frame's console.
 * It is pure dev noise — Electron already suppresses it automatically once the
 * app is packaged (`app.isPackaged`).
 *
 * This sets ONLY the log-suppression env var, and ONLY when unpackaged. It does
 * not touch contextIsolation / sandbox / webSecurity or any other CSP-relevant
 * window setting — the actual security posture is unchanged; we only stop the
 * console from re-printing the warning. Must run before any window is created
 * (Electron reads the env var when it emits the warning).
 */
export function suppressInsecureCspWarnings(): void {
  if (app.isPackaged) return
  process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true'
}

/**
 * 把 Electron / Chromium 的界面语言对齐到系统语言。
 *
 * 影响三处，都由 Chromium 的 `--lang` 决定：
 *   - Electron 菜单里 `role: 'reload'` 这类内置项的文案（读 `zh-CN.pak`）
 *   - 内嵌 Chrome DevTools 前端的面板名（Elements / Console / Network …）
 *   - 各类 Chromium 原生对话框
 *
 * 跟随系统而不是硬编码中文：英文系统上强行中文会让原生控件与页面文案混搭。
 * 必须在 `app.whenReady()` 之前调用 —— Chromium 只在启动时读一次。
 */
export function setupLocale(): void {
  if (app.commandLine.getSwitchValue('lang')) return
  // `app.getLocale()` 在 ready 之前返回系统区域设置（如 `zh-CN` / `en-US`）。
  const locale = app.getLocale()
  if (locale) app.commandLine.appendSwitch('lang', locale)
}

/**
 * Keep Electron's `userData` directory where it already is before the display
 * name changes.
 *
 * Electron derives `userData` from the app name on the first `getPath` call, so
 * `app.setName()` alone would move the project list, settings, auth session and
 * compile output to a new directory and make every existing install look empty.
 * Reading the path first (still the package-name-derived one) and pinning it
 * with `setPath` decouples the on-disk location from the display name.
 *
 * Skipped when `--user-data-dir` is passed (e2e workers, portable runs): that
 * switch already owns the location and `setPath` would override it.
 */
export function pinUserDataDir(): void {
  try {
    if (app.commandLine.hasSwitch('user-data-dir')) return
    app.setPath('userData', app.getPath('userData'))
  } catch { /* electron stub in tests */ }
}

/**
 * Configure Chrome DevTools Protocol remote-debugging-port.
 * Must be called before `app.whenReady()`.
 *
 * Priority: DIMINA_DEBUG_PORT env > workbench-settings.json > dev-mode default.
 * MCP requires CDP, so enabling MCP implicitly enables CDP on its configured port.
 */
export function setupCdpPort(): void {
  if (app.commandLine.getSwitchValue('remote-debugging-port')) return

  const envPort = process.env.DIMINA_DEBUG_PORT
  if (envPort) {
    app.commandLine.appendSwitch('remote-debugging-port', envPort)
    return
  }

  const settings = loadWorkbenchSettings()
  if (settings.cdp.enabled || settings.mcp.enabled) {
    app.commandLine.appendSwitch('remote-debugging-port', String(settings.cdp.port))
  } else if (!app.isPackaged) {
    app.commandLine.appendSwitch('remote-debugging-port', String(settings.cdp.port || DEFAULT_CDP_PORT))
  }
}
